use tauri::{AppHandle, Emitter, State};
use tauri_plugin_updater::{Updater, UpdaterExt};
#[cfg(debug_assertions)]
use url::Url;

use crate::container::AppContainer;
use crate::error::{AppError, AppResult};
use crate::models::{UpdateInfo, UpdateProgressEvent};

fn build_updater(app: &AppHandle, _container: &AppContainer) -> AppResult<Updater> {
    #[cfg(debug_assertions)]
    if let Ok(override_url) = std::env::var("AIRAPAY_OTA_ENDPOINT") {
        let trimmed = override_url.trim();
        if !trimmed.is_empty() {
            let endpoint = Url::parse(trimmed)
                .map_err(|e| AppError::Config(format!("Invalid AIRAPAY_OTA_ENDPOINT URL: {e}")))?;
            return app
                .updater_builder()
                .endpoints(vec![endpoint])
                .map_err(|e| AppError::Config(format!("Failed to set updater endpoint: {e}")))?
                .build()
                .map_err(|e| AppError::Network(format!("Failed to initialize updater: {e}")));
        }
    }

    // Release builds always use the pinned HTTPS GitHub Releases CDN endpoint from tauri.conf.json
    app.updater()
        .map_err(|e| AppError::Network(format!("Failed to initialize updater: {e}")))
}

#[tauri::command]
pub async fn update_check(
    app: AppHandle,
    container: State<'_, AppContainer>,
) -> AppResult<UpdateInfo> {
    let current_version = app.package_info().version.to_string();
    let updater = build_updater(&app, &container)?;

    let maybe_update = updater
        .check()
        .await
        .map_err(|e| AppError::Network(format!("Update check failed: {e}")))?;

    match maybe_update {
        Some(update) => Ok(UpdateInfo {
            available: true,
            current_version,
            version: Some(update.version),
            notes: update.body,
            pub_date: update.date.map(|d| d.to_string()),
        }),
        None => Ok(UpdateInfo {
            available: false,
            current_version,
            version: None,
            notes: None,
            pub_date: None,
        }),
    }
}

#[tauri::command]
pub async fn update_download_and_install(
    app: AppHandle,
    container: State<'_, AppContainer>,
    auto_relaunch: bool,
) -> AppResult<bool> {
    let updater = build_updater(&app, &container)?;
    let Some(update) = updater
        .check()
        .await
        .map_err(|e| AppError::Network(format!("Update check failed: {e}")))?
    else {
        return Ok(false);
    };

    let mut downloaded: usize = 0;
    let progress_app = app.clone();

    update
        .download_and_install(
            move |chunk_len, content_length| {
                downloaded += chunk_len;
                let _ = progress_app.emit(
                    "update://progress",
                    UpdateProgressEvent {
                        downloaded,
                        total: content_length,
                    },
                );
            },
            || {},
        )
        .await
        .map_err(|e| AppError::Network(format!("Update installation failed: {e}")))?;

    if auto_relaunch {
        app.restart();
    }

    Ok(true)
}

#[tauri::command]
pub fn update_relaunch(app: AppHandle) -> AppResult<()> {
    app.restart();
}
