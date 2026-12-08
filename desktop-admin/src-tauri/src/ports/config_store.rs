use crate::error::AppResult;
use crate::models::AppConfig;

/// Trait abstracting non-sensitive desktop client configuration persistence.
pub trait ConfigStore: Send + Sync {
    fn load(&self) -> AppResult<AppConfig>;
    fn save(&self, config: &AppConfig) -> AppResult<()>;
}
