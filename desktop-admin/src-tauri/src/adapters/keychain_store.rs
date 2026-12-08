use std::collections::HashMap;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::RwLock;

use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use rand::RngCore;
use sha2::{Digest, Sha256};

use crate::error::AppResult;
use crate::ports::secret_store::SecretStore;

const VAULT_PREFIX: &str = "v1:";

/// Cross-platform AES-256-GCM encrypted local secret store.
///
/// Stores session tokens encrypted at rest in `<config_dir>/session.vault` (mode `0o600`)
/// using a per-installation 256-bit key in `<config_dir>/.vault.key` (mode `0o600`) mixed
/// with the application service identifier via SHA-256.
///
/// This eliminates macOS Keychain password prompts ("wants to use your confidential
/// information in your keychain") that occur on unsigned or ad-hoc signed desktop builds
/// across OTA updates while keeping session secrets encrypted at rest with authenticated
/// encryption (AEAD).
pub struct KeychainSecretStore {
    service_name: String,
    vault_path: PathBuf,
    key_path: PathBuf,
    cache: RwLock<HashMap<String, String>>,
}

impl KeychainSecretStore {
    pub fn new(service_name: impl Into<String>, config_dir: PathBuf) -> Self {
        let service_name = service_name.into();
        let vault_path = config_dir.join("session.vault");
        let key_path = config_dir.join(".vault.key");
        let store = Self {
            service_name,
            vault_path,
            key_path,
            cache: RwLock::new(HashMap::new()),
        };

        let initial_map = store.read_vault_file();
        if !initial_map.is_empty() {
            if let Ok(mut guard) = store.cache.write() {
                *guard = initial_map;
            }
        }
        store
    }

    fn write_restricted_bytes(path: &Path, bytes: &[u8]) {
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let mut opts = OpenOptions::new();
        opts.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        if let Ok(mut file) = opts.open(path) {
            let _ = file.write_all(bytes);
            let _ = file.sync_all();
        }
    }

    fn load_or_create_cipher_key(&self) -> Option<[u8; 32]> {
        let raw_material: Vec<u8> = match fs::read(&self.key_path) {
            Ok(bytes) if bytes.len() >= 32 => bytes,
            _ => {
                let mut fresh = vec![0u8; 32];
                rand::thread_rng().fill_bytes(&mut fresh);
                Self::write_restricted_bytes(&self.key_path, &fresh);
                fresh
            }
        };

        let mut hasher = Sha256::new();
        hasher.update(b"airapay-vault-v1:");
        hasher.update(self.service_name.as_bytes());
        hasher.update(b":");
        hasher.update(&raw_material);
        let digest = hasher.finalize();
        let mut key = [0u8; 32];
        key.copy_from_slice(&digest);
        Some(key)
    }

    fn encrypt_map(&self, map: &HashMap<String, String>) -> Option<String> {
        let key = self.load_or_create_cipher_key()?;
        let cipher = Aes256Gcm::new_from_slice(&key).ok()?;
        let plaintext = serde_json::to_vec(map).ok()?;

        let mut nonce_bytes = [0u8; 12];
        rand::thread_rng().fill_bytes(&mut nonce_bytes);
        let nonce = Nonce::from_slice(&nonce_bytes);

        let ciphertext = cipher.encrypt(nonce, plaintext.as_ref()).ok()?;
        let mut combined = Vec::with_capacity(12 + ciphertext.len());
        combined.extend_from_slice(&nonce_bytes);
        combined.extend_from_slice(&ciphertext);

        Some(format!("{VAULT_PREFIX}{}", STANDARD.encode(combined)))
    }

    fn decrypt_payload(&self, raw: &str) -> Option<HashMap<String, String>> {
        let trimmed = raw.trim();
        if let Some(encoded) = trimmed.strip_prefix(VAULT_PREFIX) {
            let key = self.load_or_create_cipher_key()?;
            let cipher = Aes256Gcm::new_from_slice(&key).ok()?;
            let combined = STANDARD.decode(encoded).ok()?;
            if combined.len() <= 12 {
                return None;
            }
            let (nonce_bytes, ciphertext) = combined.split_at(12);
            let plaintext = cipher
                .decrypt(Nonce::from_slice(nonce_bytes), ciphertext)
                .ok()?;
            return serde_json::from_slice::<HashMap<String, String>>(&plaintext).ok();
        }

        // Seamless migration for legacy plaintext JSON session.vault files
        serde_json::from_str::<HashMap<String, String>>(trimmed).ok()
    }

    fn read_vault_file(&self) -> HashMap<String, String> {
        let Ok(raw) = fs::read_to_string(&self.vault_path) else {
            return HashMap::new();
        };
        let was_plaintext = !raw.trim_start().starts_with(VAULT_PREFIX);
        let parsed = self.decrypt_payload(&raw).unwrap_or_default();
        if was_plaintext && !parsed.is_empty() {
            // Immediately upgrade legacy plaintext vault to AES-256-GCM on disk
            self.write_vault_file(&parsed);
        }
        parsed
    }

    fn write_vault_file(&self, map: &HashMap<String, String>) {
        if map.is_empty() {
            let _ = fs::remove_file(&self.vault_path);
            return;
        }
        if let Some(encrypted) = self.encrypt_map(map) {
            Self::write_restricted_bytes(&self.vault_path, encrypted.as_bytes());
        }
    }
}

impl SecretStore for KeychainSecretStore {
    fn save_secret(&self, key: &str, value: &str) -> AppResult<()> {
        let snapshot = {
            let mut guard = self.cache.write().unwrap_or_else(|e| e.into_inner());
            guard.insert(key.to_string(), value.to_string());
            guard.clone()
        };
        self.write_vault_file(&snapshot);
        Ok(())
    }

    fn get_secret(&self, key: &str) -> AppResult<Option<String>> {
        if let Ok(guard) = self.cache.read() {
            if let Some(cached) = guard.get(key) {
                return Ok(Some(cached.clone()));
            }
        }

        let vault = self.read_vault_file();
        if let Some(secret) = vault.get(key) {
            if let Ok(mut guard) = self.cache.write() {
                guard.insert(key.to_string(), secret.clone());
            }
            return Ok(Some(secret.clone()));
        }

        Ok(None)
    }

    fn delete_secret(&self, key: &str) -> AppResult<()> {
        let snapshot = {
            let mut guard = self.cache.write().unwrap_or_else(|e| e.into_inner());
            guard.remove(key);
            guard.clone()
        };
        self.write_vault_file(&snapshot);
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
    fn vault_encrypts_persists_and_deletes_secrets_across_restarts() {
        let dir = temp_test_dir("persist");
        let service = format!("com.airapay.test.{}", std::process::id());

        let store = KeychainSecretStore::new(&service, dir.clone());
        store.save_secret("session_token", "tok_test_123").unwrap();
        assert_eq!(
            store.get_secret("session_token").unwrap().as_deref(),
            Some("tok_test_123")
        );

        // Verify on-disk vault is AES-256-GCM ciphertext, not plaintext
        let on_disk = fs::read_to_string(dir.join("session.vault")).unwrap();
        assert!(on_disk.starts_with(VAULT_PREFIX));
        assert!(!on_disk.contains("tok_test_123"));

        // Simulate app restart / fresh process reading from encrypted vault
        let reloaded = KeychainSecretStore::new(&service, dir.clone());
        assert_eq!(
            reloaded.get_secret("session_token").unwrap().as_deref(),
            Some("tok_test_123")
        );

        reloaded.delete_secret("session_token").unwrap();
        assert_eq!(reloaded.get_secret("session_token").unwrap(), None);
        assert!(!dir.join("session.vault").exists());

        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn vault_auto_migrates_legacy_plaintext_to_encrypted() {
        let dir = temp_test_dir("migrate");
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join("session.vault"),
            r#"{"owner_session_token":"legacy_tok_999"}"#,
        )
        .unwrap();

        let store = KeychainSecretStore::new("com.airapay.migrate.test", dir.clone());
        assert_eq!(
            store.get_secret("owner_session_token").unwrap().as_deref(),
            Some("legacy_tok_999")
        );

        let upgraded = fs::read_to_string(dir.join("session.vault")).unwrap();
        assert!(upgraded.starts_with(VAULT_PREFIX));
        assert!(!upgraded.contains("legacy_tok_999"));

        let _ = fs::remove_dir_all(dir);
    }
}
