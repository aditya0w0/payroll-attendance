use std::collections::HashMap;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::RwLock;
use keyring::Entry;
use crate::error::AppResult;
use crate::ports::secret_store::SecretStore;

pub struct KeychainSecretStore {
    service_name: String,
    vault_path: PathBuf,
    cache: RwLock<HashMap<String, String>>,
}

impl KeychainSecretStore {
    pub fn new(service_name: impl Into<String>, config_dir: PathBuf) -> Self {
        let vault_path = config_dir.join("session.vault");
        let initial_map = Self::read_vault_file(&vault_path);
        Self {
            service_name: service_name.into(),
            vault_path,
            cache: RwLock::new(initial_map),
        }
    }

    fn read_vault_file(path: &PathBuf) -> HashMap<String, String> {
        let Ok(raw) = fs::read_to_string(path) else {
            return HashMap::new();
        };
        serde_json::from_str::<HashMap<String, String>>(&raw).unwrap_or_default()
    }

    /// Creates/overwrites the fallback vault file with 0o600 permissions atomically at open time
    /// (eliminating the world-readable TOCTOU window). Deletes the file when empty.
    fn write_vault_file(&self, map: &HashMap<String, String>) {
        if map.is_empty() {
            let _ = fs::remove_file(&self.vault_path);
            return;
        }
        if let Some(parent) = self.vault_path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if let Ok(serialized) = serde_json::to_string(map) {
            let mut opts = OpenOptions::new();
            opts.write(true).create(true).truncate(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                opts.mode(0o600);
            }
            if let Ok(mut file) = opts.open(&self.vault_path) {
                let _ = file.write_all(serialized.as_bytes());
                let _ = file.sync_all();
            }
        }
    }

    fn remove_key_from_vault_file(&self, key: &str) {
        let mut on_disk = Self::read_vault_file(&self.vault_path);
        if on_disk.remove(key).is_some() {
            self.write_vault_file(&on_disk);
        }
    }
}

impl SecretStore for KeychainSecretStore {
    fn save_secret(&self, key: &str, value: &str) -> AppResult<()> {
        if let Ok(mut guard) = self.cache.write() {
            guard.insert(key.to_string(), value.to_string());
        }

        // Primary: persist securely in OS Keychain; never leave plaintext session.vault if Keychain succeeds
        let persisted_in_keychain = Entry::new(&self.service_name, key)
            .and_then(|entry| entry.set_password(value))
            .is_ok();

        if persisted_in_keychain {
            self.remove_key_from_vault_file(key);
        } else {
            // Fallback only when OS Keychain is unavailable (e.g. headless CI)
            let mut on_disk = Self::read_vault_file(&self.vault_path);
            on_disk.insert(key.to_string(), value.to_string());
            self.write_vault_file(&on_disk);
        }
        Ok(())
    }

    fn get_secret(&self, key: &str) -> AppResult<Option<String>> {
        if let Ok(guard) = self.cache.read() {
            if let Some(cached) = guard.get(key) {
                return Ok(Some(cached.clone()));
            }
        }

        if let Ok(entry) = Entry::new(&self.service_name, key) {
            if let Ok(secret) = entry.get_password() {
                if let Ok(mut guard) = self.cache.write() {
                    guard.insert(key.to_string(), secret.clone());
                }
                self.remove_key_from_vault_file(key);
                return Ok(Some(secret));
            }
        }

        let vault = Self::read_vault_file(&self.vault_path);
        if let Some(secret) = vault.get(key) {
            if let Ok(mut guard) = self.cache.write() {
                guard.insert(key.to_string(), secret.clone());
            }
            return Ok(Some(secret.clone()));
        }

        Ok(None)
    }

    fn delete_secret(&self, key: &str) -> AppResult<()> {
        if let Ok(mut guard) = self.cache.write() {
            guard.remove(key);
        }
        self.remove_key_from_vault_file(key);

        if let Ok(entry) = Entry::new(&self.service_name, key) {
            match entry.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => {}
                Err(e) => eprintln!("Keychain delete warning for '{key}': {e}"),
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_test_dir(suffix: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!("airapay_vault_test_{suffix}_{nanos}"))
    }

    #[test]
    fn vault_persists_and_deletes_secrets_across_restarts() {
        let dir = temp_test_dir("persist");
        let service = format!("com.airapay.test.{}", std::process::id());

        let store = KeychainSecretStore::new(&service, dir.clone());
        store.save_secret("session_token", "tok_test_123").unwrap();
        assert_eq!(
            store.get_secret("session_token").unwrap().as_deref(),
            Some("tok_test_123")
        );

        // Simulate app restart / fresh process reading from vault file
        let reloaded = KeychainSecretStore::new(&service, dir.clone());
        assert_eq!(
            reloaded.get_secret("session_token").unwrap().as_deref(),
            Some("tok_test_123")
        );

        reloaded.delete_secret("session_token").unwrap();
        assert_eq!(reloaded.get_secret("session_token").unwrap(), None);

        let _ = fs::remove_dir_all(dir);
    }
}
