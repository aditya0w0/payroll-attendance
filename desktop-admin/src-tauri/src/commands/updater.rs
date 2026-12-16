use std::cmp::Ordering;
use std::time::Duration;
use reqwest::Client;
use serde::Deserialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_updater::UpdaterExt;
use url::Url;

use crate::container::AppContainer;
use crate::error::{AppError, AppResult};
use crate::models::{UpdateInfo, UpdateProgressEvent};

const RELEASES_API_URL: &str = "https://api.github.com/repos/aditya0w0/airapay-releases/releases?per_page=25";

#[derive(Debug, Deserialize)]
struct GitHubAsset {
    name: String,
    browser_download_url: String,
}

#[derive(Debug, Deserialize)]
struct GitHubRelease {
    tag_name: String,
    body: Option<String>,
    draft: Option<bool>,
    prerelease: Option<bool>,
    published_at: Option<String>,
    html_url: Option<String>,
    assets: Option<Vec<GitHubAsset>>,
}

struct ResolvedRelease {
    version: String,
    notes: Option<String>,
    pub_date: Option<String>,
    manifest_url: Option<String>,
    release_url: Option<String>,
    can_auto_install: bool,
}

fn normalize_channel(channel: Option<String>) -> &'static str {
    match channel.as_deref().map(str::trim) {
        Some(c) if c.eq_ignore_ascii_case("beta") => "beta",
        _ => "stable",
    }
}

fn current_platform_key() -> &'static str {
    #[cfg(target_os = "windows")]
    {
        "windows-x86_64"
    }
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    {
        "darwin-aarch64"
    }
    #[cfg(all(target_os = "macos", not(target_arch = "aarch64")))]
    {
        "darwin-x86_64"
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        "linux-x86_64"
    }
}

fn parse_semver(raw: &str) -> (Vec<u64>, Vec<String>) {
    let without_build = raw.split('+').next().unwrap_or(raw);
    let mut parts = without_build.splitn(2, '-');
    let core = parts
        .next()
        .unwrap_or("")
        .split('.')
        .map(|s| s.parse::<u64>().unwrap_or(0))
        .collect::<Vec<_>>();
    let pre = parts
        .next()
        .map(|p| p.split('.').map(|s| s.to_string()).collect::<Vec<_>>())
        .unwrap_or_default();
    (core, pre)
}

fn compare_semver(a: &str, b: &str) -> Ordering {
    let (ca, pa) = parse_semver(a);
    let (cb, pb) = parse_semver(b);
    let max_core = ca.len().max(cb.len());
    for i in 0..max_core {
        let va = *ca.get(i).unwrap_or(&0);
        let vb = *cb.get(i).unwrap_or(&0);
        match va.cmp(&vb) {
            Ordering::Equal => {}
            ord => return ord,
        }
    }
    match (pa.is_empty(), pb.is_empty()) {
        (true, true) => Ordering::Equal,
        (true, false) => Ordering::Greater,
        (false, true) => Ordering::Less,
        (false, false) => {
            let max_pre = pa.len().max(pb.len());
            for i in 0..max_pre {
                match (pa.get(i), pb.get(i)) {
                    (None, Some(_)) => return Ordering::Less,
                    (Some(_), None) => return Ordering::Greater,
                    (Some(sa), Some(sb)) => {
                        let ord = match (sa.parse::<u64>(), sb.parse::<u64>()) {
                            (Ok(na), Ok(nb)) => na.cmp(&nb),
                            _ => sa.cmp(sb),
                        };
                        if ord != Ordering::Equal {
                            return ord;
                        }
                    }
                    (None, None) => {}
                }
            }
            Ordering::Equal
        }
    }
}

fn pick_installer_url(assets: &[GitHubAsset], platform_key: &str, html_url: Option<String>) -> Option<String> {
    let exact = match platform_key {
        "windows-x86_64" => assets.iter().find(|a| a.name.ends_with("-setup.exe")),
        "darwin-aarch64" => assets.iter().find(|a| a.name.ends_with("_aarch64.dmg")),
        "darwin-x86_64" => assets.iter().find(|a| a.name.ends_with("_x64.dmg")),
        _ => None,
    };
    exact.map(|a| a.browser_download_url.clone()).or(html_url)
}

async fn resolve_channel_release(
    channel: &str,
    skip_manifest_if_not_newer_than: Option<&str>,
) -> AppResult<Option<ResolvedRelease>> {
    let client = Client::builder()
        .connect_timeout(Duration::from_secs(6))
        .timeout(Duration::from_secs(12))
        .user_agent("AiraPayAdminDesktop/1.0")
        .build()
        .map_err(|e| AppError::Network(format!("Failed to initialize updater HTTP client: {e}")))?;

    let resp = client
        .get(RELEASES_API_URL)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| AppError::Network(format!("Gagal menghubungi server pembaruan: {e}")))?;

    if !resp.status().is_success() {
        return Err(AppError::Network(format!(
            "Server pembaruan mengembalikan status HTTP {}.",
            resp.status().as_u16()
        )));
    }

    let releases: Vec<GitHubRelease> = resp
        .json()
        .await
        .map_err(|e| AppError::Network(format!("Format daftar rilis tidak valid: {e}")))?;

    let mut matching: Vec<(String, GitHubRelease)> = releases
        .into_iter()
        .filter_map(|r| {
            if r.draft.unwrap_or(false) {
                return None;
            }
            let version = r.tag_name.strip_prefix('v')?.to_string();
            let first_char = version.chars().next()?;
            if !first_char.is_ascii_digit() {
                return None;
            }
            let is_beta = r.prerelease.unwrap_or(false) || version.contains('-');
            if channel == "stable" && is_beta {
                return None;
            }
            Some((version, r))
        })
        .collect();

    matching.sort_by(|a, b| compare_semver(&b.0, &a.0));

    let Some((version, release)) = matching.into_iter().next() else {
        return Ok(None);
    };

    let assets = release.assets.unwrap_or_default();
    let platform_key = current_platform_key();
    let manifest_asset = assets.iter().find(|a| a.name == "latest.json");

    let mut can_auto_install = false;
    let mut manifest_url: Option<String> = None;

    let should_fetch_manifest = match skip_manifest_if_not_newer_than {
        Some(cur) => compare_semver(&version, cur) == Ordering::Greater,
        None => true,
    };

    if should_fetch_manifest {
        if let Some(asset) = manifest_asset {
            if let Ok(m_resp) = client.get(&asset.browser_download_url).send().await {
                if m_resp.status().is_success() {
                    if let Ok(json_val) = m_resp.json::<Value>().await {
                        let has_platform = json_val
                            .get("platforms")
                            .and_then(|p| p.get(platform_key))
                            .and_then(|entry| entry.get("signature"))
                            .and_then(|s| s.as_str())
                            .map(|s| !s.trim().is_empty())
                            .unwrap_or(false);
                        if has_platform {
                            can_auto_install = true;
                            manifest_url = Some(asset.browser_download_url.clone());
                        }
                    }
                }
            }
        }
    }

    let release_url = pick_installer_url(&assets, platform_key, release.html_url);

    Ok(Some(ResolvedRelease {
        version,
        notes: release.body.map(|b| b.trim().to_string()).filter(|b| !b.is_empty()),
        pub_date: release.published_at,
        manifest_url,
        release_url,
        can_auto_install,
    }))
}

#[tauri::command]
pub async fn update_check(
    app: AppHandle,
    _container: State<'_, AppContainer>,
    channel: Option<String>,
) -> AppResult<UpdateInfo> {
    let current_version = app.package_info().version.to_string();
    let resolved_channel = normalize_channel(channel);

    let Some(latest) = resolve_channel_release(resolved_channel, Some(&current_version)).await? else {
        return Ok(UpdateInfo {
            available: false,
            current_version,
            channel: resolved_channel.to_string(),
            version: None,
            notes: None,
            pub_date: None,
            release_url: None,
            can_auto_install: false,
        });
    };

    let is_newer = compare_semver(&latest.version, &current_version) == Ordering::Greater;
    if !is_newer {
        return Ok(UpdateInfo {
            available: false,
            current_version,
            channel: resolved_channel.to_string(),
            version: None,
            notes: None,
            pub_date: None,
            release_url: None,
            can_auto_install: false,
        });
    }

    Ok(UpdateInfo {
        available: true,
        current_version,
        channel: resolved_channel.to_string(),
        version: Some(latest.version),
        notes: latest.notes,
        pub_date: latest.pub_date,
        release_url: latest.release_url,
        can_auto_install: latest.can_auto_install,
    })
}

#[tauri::command]
pub async fn update_download_and_install(
    app: AppHandle,
    _container: State<'_, AppContainer>,
    auto_relaunch: bool,
    channel: Option<String>,
) -> AppResult<bool> {
    let resolved_channel = normalize_channel(channel);
    let Some(latest) = resolve_channel_release(resolved_channel, None).await? else {
        return Ok(false);
    };

    let Some(manifest_url) = latest.manifest_url else {
        return Err(AppError::Network(
            "Paket OTA otomatis bertanda tangan belum tersedia untuk platform ini — gunakan tombol Unduh Installer.".into(),
        ));
    };

    let endpoint = Url::parse(&manifest_url)
        .map_err(|e| AppError::Config(format!("URL manifest pembaruan tidak valid: {e}")))?;

    let updater = app
        .updater_builder()
        .endpoints(vec![endpoint])
        .map_err(|e| AppError::Config(format!("Gagal menyiapkan endpoint updater: {e}")))?
        .build()
        .map_err(|e| AppError::Network(format!("Gagal menginisialisasi updater: {e}")))?;

    let Some(update) = updater
        .check()
        .await
        .map_err(|e| AppError::Network(format!("Pemeriksaan pembaruan gagal: {e}")))?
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
        .map_err(|e| AppError::Network(format!("Pemasangan pembaruan gagal: {e}")))?;

    if auto_relaunch {
        app.restart();
    }

    Ok(true)
}

#[tauri::command]
pub fn update_relaunch(app: AppHandle) -> AppResult<()> {
    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_semver_with_beta_prerelease_precedence() {
        assert_eq!(compare_semver("1.0.22-beta.2", "1.0.22-beta.1"), Ordering::Greater);
        assert_eq!(compare_semver("1.0.22-beta.1", "1.0.21"), Ordering::Greater);
        assert_eq!(compare_semver("1.0.22", "1.0.22-beta.2"), Ordering::Greater);
        assert_eq!(compare_semver("1.0.21", "1.0.22-beta.1"), Ordering::Less);
        assert_eq!(compare_semver("1.0.22-beta.2", "1.0.22-beta.2"), Ordering::Equal);
    }

    #[test]
    fn normalizes_update_channel_strictly_to_stable_or_beta() {
        assert_eq!(normalize_channel(None), "stable");
        assert_eq!(normalize_channel(Some("stable".into())), "stable");
        assert_eq!(normalize_channel(Some("BETA".into())), "beta");
        assert_eq!(normalize_channel(Some("nightly".into())), "stable");
    }
}
