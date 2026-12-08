use std::time::Duration;
use reqwest::Client;
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

#[derive(Debug, Deserialize)]
struct IpifyResponse {
    ip: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeoLocation {
    pub latitude: f64,
    pub longitude: f64,
    pub label: Option<String>,
}

#[derive(Debug, Deserialize)]
struct IpWhoIsResponse {
    success: Option<bool>,
    latitude: Option<f64>,
    longitude: Option<f64>,
    city: Option<String>,
    region: Option<String>,
}

#[derive(Debug, Deserialize)]
struct IpApiResponse {
    latitude: Option<f64>,
    longitude: Option<f64>,
    city: Option<String>,
    region: Option<String>,
}

#[tauri::command]
pub async fn network_detect_public_ip() -> AppResult<String> {
    let client = Client::builder()
        .timeout(Duration::from_secs(6))
        .user_agent("AiraPayAdminDesktop/1.0")
        .build()
        .map_err(|e| AppError::Network(format!("Failed to initialize HTTP client: {e}")))?;

    if let Ok(resp) = client
        .get("https://api.ipify.org?format=json")
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(parsed) = resp.json::<IpifyResponse>().await {
                let ip = parsed.ip.trim().to_string();
                if !ip.is_empty() {
                    return Ok(ip);
                }
            }
        }
    }

    let fallback = client
        .get("https://checkip.amazonaws.com")
        .send()
        .await
        .map_err(|e| AppError::Network(format!("Failed to detect public IP: {e}")))?;

    if !fallback.status().is_success() {
        return Err(AppError::Network(
            "Unable to detect public WAN IP from network providers.".into(),
        ));
    }

    let text = fallback
        .text()
        .await
        .map_err(|e| AppError::Network(format!("Failed to read public IP response: {e}")))?;
    let ip = text.trim().to_string();
    if ip.is_empty() {
        return Err(AppError::Network("Public IP response was empty.".into()));
    }
    Ok(ip)
}

#[tauri::command]
pub async fn network_detect_location() -> AppResult<GeoLocation> {
    let client = Client::builder()
        .timeout(Duration::from_secs(6))
        .user_agent("AiraPayAdminDesktop/1.0")
        .build()
        .map_err(|e| AppError::Network(format!("Failed to initialize HTTP client: {e}")))?;

    if let Ok(resp) = client.get("https://ipwho.is/").send().await {
        if resp.status().is_success() {
            if let Ok(parsed) = resp.json::<IpWhoIsResponse>().await {
                if parsed.success.unwrap_or(true) {
                    if let (Some(lat), Some(lng)) = (parsed.latitude, parsed.longitude) {
                        let label = match (parsed.city, parsed.region) {
                            (Some(c), Some(r)) if !c.is_empty() && !r.is_empty() => Some(format!("{c}, {r}")),
                            (Some(c), _) if !c.is_empty() => Some(c),
                            _ => None,
                        };
                        return Ok(GeoLocation {
                            latitude: lat,
                            longitude: lng,
                            label,
                        });
                    }
                }
            }
        }
    }

    let fallback = client
        .get("https://ipapi.co/json/")
        .send()
        .await
        .map_err(|e| AppError::Network(format!("Failed to detect location: {e}")))?;

    if fallback.status().is_success() {
        if let Ok(parsed) = fallback.json::<IpApiResponse>().await {
            if let (Some(lat), Some(lng)) = (parsed.latitude, parsed.longitude) {
                let label = match (parsed.city, parsed.region) {
                    (Some(c), Some(r)) if !c.is_empty() && !r.is_empty() => Some(format!("{c}, {r}")),
                    (Some(c), _) if !c.is_empty() => Some(c),
                    _ => None,
                };
                return Ok(GeoLocation {
                    latitude: lat,
                    longitude: lng,
                    label,
                });
            }
        }
    }

    Err(AppError::Network(
        "Unable to detect current location automatically.".into(),
    ))
}
