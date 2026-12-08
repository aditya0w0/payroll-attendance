use tauri::State;

use crate::container::AppContainer;
use crate::error::AppResult;
use crate::models::AppConfig;

#[tauri::command]
pub fn config_get(container: State<'_, AppContainer>) -> AppResult<AppConfig> {
    container.auth_service.get_config()
}

#[tauri::command]
pub fn config_save(
    config: AppConfig,
    container: State<'_, AppContainer>,
) -> AppResult<AppConfig> {
    container.auth_service.save_config(config)
}
