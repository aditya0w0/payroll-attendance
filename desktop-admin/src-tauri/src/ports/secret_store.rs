use crate::error::AppResult;

/// Trait abstracting secure OS credential storage (e.g. macOS Keychain, Windows Credential Manager).
pub trait SecretStore: Send + Sync {
    fn save_secret(&self, key: &str, value: &str) -> AppResult<()>;
    fn get_secret(&self, key: &str) -> AppResult<Option<String>>;
    fn delete_secret(&self, key: &str) -> AppResult<()>;
}
