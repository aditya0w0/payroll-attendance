use std::fs;
use std::path::PathBuf;
use std::sync::RwLock;
use crate::error::{AppError, AppResult};
use crate::models::AppConfig;
use crate::ports::config_store::ConfigStore;

pub struct FileConfigStore {
    config_path: PathBuf,
    cache: RwLock<Option<AppConfig>>,
}

impl FileConfigStore {
    pub fn new(config_dir: PathBuf) -> Self {
        Self {
            config_path: config_dir.join("config.json"),
            cache: RwLock::new(None),
        }
    }
}

impl ConfigStore for FileConfigStore {
    fn load(&self) -> AppResult<AppConfig> {
        if let Ok(guard) = self.cache.read() {
            if let Some(cached) = guard.as_ref() {
                return Ok(cached.clone());
            }
        }

        #[allow(unused_mut)]
        let mut loaded: AppConfig = if !self.config_path.exists() {
            AppConfig::default()
        } else {
            match fs::read_to_string(&self.config_path)
                .ok()
                .and_then(|raw| serde_json::from_str::<AppConfig>(&raw).ok())
            {
                Some(parsed) => parsed,
                None => {
                    // Self-heal corrupted config.json cleanly back to defaults
                    let fallback = AppConfig::default();
                    let _ = self.save(&fallback);
                    fallback
                }
            }
        };

        // In production release builds, auto-migrate stale local dev URLs to the cloud backend
        // so client handoffs never depend on a developer's local machine.
        #[cfg(not(debug_assertions))]
        {
            let trimmed = loaded.api_base_url.trim().trim_end_matches('/');
            if matches!(
                trimmed,
                "" | "http://localhost:3000" | "http://127.0.0.1:3000"
            ) {
                loaded.api_base_url = option_env!("AIRAPAY_API_BASE_URL")
                    .unwrap_or(crate::models::DEFAULT_PRODUCTION_API_URL)
                    .to_string();
                let _ = self.save(&loaded);
            }
        }

        if let Ok(mut guard) = self.cache.write() {
            *guard = Some(loaded.clone());
        }
        Ok(loaded)
    }

    fn save(&self, config: &AppConfig) -> AppResult<()> {
        if let Some(parent) = self.config_path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| AppError::Io(format!("Unable to create config directory: {e}")))?;
        }
        let formatted = serde_json::to_string_pretty(config)
            .map_err(|e| AppError::Config(format!("Failed to serialize config: {e}")))?;
        fs::write(&self.config_path, formatted)
            .map_err(|e| AppError::Io(format!("Unable to write config file: {e}")))?;

        if let Ok(mut guard) = self.cache.write() {
            *guard = Some(config.clone());
        }
        Ok(())
    }
}
