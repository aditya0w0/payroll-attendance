use tauri::State;

use crate::container::AppContainer;
use crate::error::{AppError, AppResult};
use crate::models::AppConfig;

#[tauri::command]
pub async fn config_get(container: State<'_, AppContainer>) -> AppResult<AppConfig> {
    let svc = container.auth_service.clone();
    tokio::task::spawn_blocking(move || svc.get_config())
        .await
        .map_err(|e| AppError::Io(format!("Failed to read config: {e}")))?
}

#[tauri::command]
pub async fn config_save(
    config: AppConfig,
    container: State<'_, AppContainer>,
) -> AppResult<AppConfig> {
    let svc = container.auth_service.clone();
    tokio::task::spawn_blocking(move || svc.save_config(config))
        .await
        .map_err(|e| AppError::Io(format!("Failed to save config: {e}")))?
}
