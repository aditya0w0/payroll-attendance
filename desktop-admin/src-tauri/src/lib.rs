pub mod adapters;
pub mod commands;
pub mod container;
pub mod error;
pub mod models;
pub mod ports;
pub mod services;

use std::sync::Arc;
use tauri::Manager;
use tauri_plugin_deep_link::DeepLinkExt;

use adapters::auth0_google::DeepLinkCallbackHub;
use container::AppContainer;

fn focus_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();

    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            focus_main_window(app);
        }));
    }

    builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let deep_link_hub = Arc::new(DeepLinkCallbackHub::new());

            #[cfg(any(target_os = "windows", target_os = "linux"))]
            {
                let _ = app.deep_link().register_all();
            }

            let hub_for_events = Arc::clone(&deep_link_hub);
            let app_handle = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                for url in event.urls() {
                    if hub_for_events.deliver(url.to_string()) {
                        focus_main_window(&app_handle);
                    }
                }
            });

            let config_dir = app.path().app_config_dir()?;
            let container = AppContainer::build(config_dir, deep_link_hub)?;
            app.manage(container);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::auth::auth_login_google,
            commands::auth::auth_activate_owner,
            commands::auth::auth_login_credentials,
            commands::auth::auth_restore_session,
            commands::auth::auth_logout,
            commands::config::config_get,
            commands::config::config_save,
            commands::gateway::admin_api_request,
            commands::network::network_detect_public_ip,
            commands::network::network_detect_local_network,
            commands::network::network_detect_location,
            commands::updater::update_check,
            commands::updater::update_download_and_install,
            commands::updater::update_relaunch,
        ])
        .run(tauri::generate_context!())
        .expect("error while running AiraPay Admin Desktop");
}
