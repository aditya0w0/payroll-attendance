use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

use crate::container::AppContainer;
use crate::error::{AppError, AppResult};
use crate::models::AuthSession;

#[tauri::command]
pub async fn auth_login_google(
    app: AppHandle,
    container: State<'_, AppContainer>,
) -> AppResult<AuthSession> {
    let opener_app = app.clone();
    container
        .auth_service
        .login_with_auth0_google(Box::new(move |url: String| {
            opener_app
                .opener()
                .open_url(url, None::<&str>)
                .map_err(|e| AppError::OAuth(format!("Failed to open system browser: {e}")))
        }))
        .await
}

#[tauri::command]
pub async fn auth_activate_owner(
    activation_token: String,
    activation_code: String,
    container: State<'_, AppContainer>,
) -> AppResult<AuthSession> {
    container
        .auth_service
        .activate_owner_with_code(activation_token, activation_code)
        .await
}

#[tauri::command]
pub async fn auth_login_credentials(
    identifier: String,
    password: String,
    container: State<'_, AppContainer>,
) -> AppResult<AuthSession> {
    container
        .auth_service
        .login_with_credentials(identifier, password)
        .await
}

#[tauri::command]
pub async fn auth_restore_session(container: State<'_, AppContainer>) -> AppResult<AuthSession> {
    container.auth_service.restore_session().await
}

#[tauri::command]
pub async fn auth_logout(container: State<'_, AppContainer>) -> AppResult<()> {
    container.auth_service.logout().await
}
