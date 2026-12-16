use std::net::UdpSocket;
use std::process::Command;
use std::time::Duration;
use reqwest::Client;
use serde::{Deserialize, Serialize};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalNetworkInfo {
    pub local_lan_ip: Option<String>,
    pub connection_type: String,
    pub interface_name: Option<String>,
    pub wifi_ssid: Option<String>,
    pub wifi_bssid: Option<String>,
    pub gateway_ip: Option<String>,
    pub gateway_mac: Option<String>,
}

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
    pub accuracy_meters: Option<f64>,
    pub source: String, // "corelocation" | "winrt" | "ip"
    pub position_source: Option<String>, // "satellite" | "wifi" | "cellular" | "ip" | "default"
    pub denied: Option<bool>,
}

#[cfg(target_os = "macos")]
#[repr(C)]
struct AiraPayMacLocationResult {
    ok: i32,
    denied: i32,
    latitude: f64,
    longitude: f64,
    accuracy: f64,
}

#[cfg(target_os = "macos")]
extern "C" {
    fn airapay_macos_get_location(timeout_seconds: i32) -> AiraPayMacLocationResult;
}

#[cfg(target_os = "macos")]
async fn detect_macos_corelocation() -> Result<Option<GeoLocation>, bool> {
    let Ok(res) = tokio::task::spawn_blocking(|| unsafe { airapay_macos_get_location(12) }).await
    else {
        return Ok(None);
    };
    if res.denied == 1 {
        return Err(true);
    }
    if res.ok == 1 && res.latitude.is_finite() && res.longitude.is_finite() {
        Ok(Some(GeoLocation {
            latitude: (res.latitude * 1_000_000.0).round() / 1_000_000.0,
            longitude: (res.longitude * 1_000_000.0).round() / 1_000_000.0,
            label: Some("macOS CoreLocation".into()),
            accuracy_meters: if res.accuracy > 0.0 {
                Some(res.accuracy.round())
            } else {
                None
            },
            source: "corelocation".into(),
            position_source: Some("wifi".into()),
            denied: Some(false),
        }))
    } else {
        Ok(None)
    }
}

#[cfg(target_os = "windows")]
async fn detect_windows_location() -> Result<Option<GeoLocation>, bool> {
    use windows::Devices::Geolocation::{
        GeolocationAccessStatus, Geolocator, PositionAccuracy, PositionSource,
    };
    use windows::Foundation::TimeSpan;

    let res = tokio::task::spawn_blocking(|| -> Result<Option<GeoLocation>, bool> {
        let access = match Geolocator::RequestAccessAsync().and_then(|op| op.join()) {
            Ok(status) => status,
            Err(_) => return Ok(None),
        };
        if access == GeolocationAccessStatus::Denied {
            return Err(true);
        }

        let Ok(locator) = Geolocator::new() else {
            return Ok(None);
        };
        let _ = locator.SetDesiredAccuracy(PositionAccuracy::High);

        let fetch_once = |max_age_secs: i64, timeout_secs: i64| -> Option<(f64, f64, f64, String)> {
            let max_age = TimeSpan {
                Duration: max_age_secs * 10_000_000,
            };
            let timeout = TimeSpan {
                Duration: timeout_secs * 10_000_000,
            };
            let pos = locator
                .GetGeopositionAsyncWithAgeAndTimeout(max_age, timeout)
                .ok()?
                .join()
                .ok()?;
            let coord = pos.Coordinate().ok()?;
            let point = coord.Point().ok()?.Position().ok()?;
            let acc = coord.Accuracy().unwrap_or(500.0);
            let pos_source = match coord.PositionSource() {
                Ok(PositionSource::Satellite) => "satellite",
                Ok(PositionSource::WiFi) => "wifi",
                Ok(PositionSource::Cellular) => "cellular",
                Ok(PositionSource::IPAddress) => "ip",
                Ok(PositionSource::Default) => "default",
                Ok(PositionSource::Obfuscated) => "obfuscated",
                _ => "unknown",
            }
            .to_string();
            if point.Latitude.is_finite() && point.Longitude.is_finite() {
                Some((point.Latitude, point.Longitude, acc, pos_source))
            } else {
                None
            }
        };

        let mut best = fetch_once(5, 8);

        // If the first Windows Wi-Fi/GNSS fix is coarse (> 40m) and not an IP-only desktop, give OS 1.5s to refine
        if let Some((_, _, first_acc, ref first_src)) = best {
            if first_acc > 40.0 && first_src != "ip" {
                std::thread::sleep(Duration::from_millis(1500));
                if let Some(second) = fetch_once(0, 6) {
                    if second.2 < first_acc {
                        best = Some(second);
                    }
                }
            }
        }

        Ok(best.map(|(lat, lng, acc, pos_src)| GeoLocation {
            latitude: (lat * 1_000_000.0).round() / 1_000_000.0,
            longitude: (lng * 1_000_000.0).round() / 1_000_000.0,
            label: Some("Windows Location Service".into()),
            accuracy_meters: if acc > 0.0 && acc.is_finite() {
                Some(acc.round())
            } else {
                None
            },
            source: "winrt".into(),
            position_source: Some(pos_src),
            denied: Some(false),
        }))
    })
    .await;

    match res {
        Ok(inner) => inner,
        Err(_) => Ok(None),
    }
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
    #[allow(unused_mut)]
    let mut os_denied = false;

    // 1. Native OS location:
    //    - macOS: CoreLocation (Apple Wi-Fi Positioning System, ~15-35m accuracy)
    //    - Windows: WinRT Windows.Devices.Geolocation.Geolocator (Wi-Fi/GNSS, ~15-50m accuracy)
    #[cfg(target_os = "macos")]
    {
        match detect_macos_corelocation().await {
            Ok(Some(native_loc)) => return Ok(native_loc),
            Err(true) => os_denied = true,
            _ => {}
        }
    }

    #[cfg(target_os = "windows")]
    {
        match detect_windows_location().await {
            Ok(Some(native_loc)) => return Ok(native_loc),
            Err(true) => os_denied = true,
            _ => {}
        }
    }

    // 2. Fallback to ISP IP geolocation (city-level accuracy only; UI must NOT overwrite saved pin)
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
                            accuracy_meters: Some(15000.0),
                            source: "ip".into(),
                            position_source: Some("ip".into()),
                            denied: Some(os_denied),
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
                    accuracy_meters: Some(15000.0),
                    source: "ip".into(),
                    position_source: Some("ip".into()),
                    denied: Some(os_denied),
                });
            }
        }
    }

    Err(AppError::Network(
        "Unable to detect current location automatically.".into(),
    ))
}

fn normalize_mac(raw: &str) -> Option<String> {
    let cleaned = raw.trim().to_lowercase().replace('-', ":");
    if cleaned.is_empty() || cleaned.contains("redacted") {
        return None;
    }
    let parts: Vec<&str> = cleaned.split(':').collect();
    if parts.len() != 6 {
        return None;
    }
    let mut padded = Vec::with_capacity(6);
    for octet in parts {
        if octet.is_empty() || octet.len() > 2 || !octet.chars().all(|c| c.is_ascii_hexdigit()) {
            return None;
        }
        padded.push(format!("{:0>2}", octet));
    }
    let normalized = padded.join(":");
    if matches!(
        normalized.as_str(),
        "00:00:00:00:00:00" | "02:00:00:00:00:00" | "ff:ff:ff:ff:ff:ff"
    ) {
        return None;
    }
    Some(normalized)
}

fn detect_local_lan_ip() -> Option<String> {
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("1.1.1.1:80").ok()?;
    let ip = socket.local_addr().ok()?.ip().to_string();
    if ip.starts_with("127.") || ip == "::1" || ip == "0.0.0.0" {
        None
    } else {
        Some(ip)
    }
}

fn run_cmd_stdout(program: &str, args: &[&str]) -> Option<String> {
    let mut cmd = Command::new(program);
    cmd.args(args);
    #[cfg(target_os = "windows")]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&out.stdout).to_string())
}

#[cfg(target_os = "macos")]
fn detect_os_network_details(local_lan_ip: Option<String>) -> LocalNetworkInfo {
    let mut interface_name: Option<String> = None;
    let mut gateway_ip: Option<String> = None;

    if let Some(route_out) = run_cmd_stdout("route", &["-n", "get", "default"]) {
        for line in route_out.lines() {
            let trimmed = line.trim();
            if let Some(val) = trimmed.strip_prefix("interface:") {
                let v = val.trim();
                if !v.is_empty() {
                    interface_name = Some(v.to_string());
                }
            } else if let Some(val) = trimmed.strip_prefix("gateway:") {
                let v = val.trim();
                if !v.is_empty() {
                    gateway_ip = Some(v.to_string());
                }
            }
        }
    }

    let mut gateway_mac: Option<String> = None;
    if let Some(ref gw) = gateway_ip {
        if let Some(arp_out) = run_cmd_stdout("arp", &["-n", gw]) {
            if let Some(after_at) = arp_out.split(" at ").nth(1) {
                if let Some(raw_mac) = after_at.split_whitespace().next() {
                    gateway_mac = normalize_mac(raw_mac);
                }
            }
        }
    }

    let mut connection_type = "unknown".to_string();
    let mut wifi_iface: Option<String> = None;
    if let Some(hw_out) = run_cmd_stdout("networksetup", &["-listallhardwareports"]) {
        let mut current_port = String::new();
        for line in hw_out.lines() {
            let trimmed = line.trim();
            if let Some(port) = trimmed.strip_prefix("Hardware Port:") {
                current_port = port.trim().to_lowercase();
            } else if let Some(dev) = trimmed.strip_prefix("Device:") {
                let dev = dev.trim();
                if current_port.contains("wi-fi") || current_port.contains("airport") {
                    wifi_iface = Some(dev.to_string());
                }
                if interface_name.as_deref() == Some(dev) {
                    if current_port.contains("wi-fi") || current_port.contains("airport") {
                        connection_type = "wifi".to_string();
                    } else if current_port.contains("ethernet")
                        || current_port.contains("lan")
                        || current_port.contains("usb")
                        || current_port.contains("thunderbolt")
                    {
                        connection_type = "ethernet".to_string();
                    }
                }
            }
        }
    }

    let mut wifi_ssid: Option<String> = None;
    let mut wifi_bssid: Option<String> = None;
    let probe_wifi_iface = if connection_type == "wifi" {
        interface_name.clone()
    } else {
        wifi_iface
    };

    if let Some(ref wdev) = probe_wifi_iface {
        if let Some(summary) = run_cmd_stdout("ipconfig", &["getsummary", wdev]) {
            for line in summary.lines() {
                let trimmed = line.trim();
                if let Some((key, val)) = trimmed.split_once(':') {
                    let k = key.trim();
                    let v = val.trim();
                    if k == "SSID" && !v.is_empty() && !v.to_lowercase().contains("redacted") {
                        wifi_ssid = Some(v.to_string());
                    } else if k == "BSSID" {
                        if let Some(mac) = normalize_mac(v) {
                            wifi_bssid = Some(mac);
                        }
                    }
                }
            }
        }
        if wifi_ssid.is_none() {
            if let Some(ap_out) = run_cmd_stdout("networksetup", &["-getairportnetwork", wdev]) {
                if let Some(ssid) = ap_out.split("Current Wi-Fi Network:").nth(1) {
                    let s = ssid.trim();
                    if !s.is_empty() {
                        wifi_ssid = Some(s.to_string());
                    }
                }
            }
        }
    }

    if connection_type == "unknown" {
        if wifi_bssid.is_some() || wifi_ssid.is_some() {
            connection_type = "wifi".to_string();
        } else if local_lan_ip.is_some() {
            connection_type = "ethernet".to_string();
        }
    }

    LocalNetworkInfo {
        local_lan_ip,
        connection_type,
        interface_name,
        wifi_ssid,
        wifi_bssid,
        gateway_ip,
        gateway_mac,
    }
}

#[cfg(target_os = "windows")]
fn detect_os_network_details(local_lan_ip: Option<String>) -> LocalNetworkInfo {
    let mut connection_type = "unknown".to_string();
    let mut interface_name: Option<String> = None;
    let mut wifi_ssid: Option<String> = None;
    let mut wifi_bssid: Option<String> = None;
    let mut wifi_connected = false;

    if let Some(wlan_out) = run_cmd_stdout("netsh", &["wlan", "show", "interfaces"]) {
        for line in wlan_out.lines() {
            if let Some((k_raw, v_raw)) = line.split_once(':') {
                let k = k_raw.trim().to_lowercase();
                let v = v_raw.trim();
                if k == "name" && interface_name.is_none() && !v.is_empty() {
                    interface_name = Some(v.to_string());
                } else if k == "state" && v.to_lowercase().contains("connected") {
                    wifi_connected = true;
                } else if k == "ssid" && !v.is_empty() {
                    wifi_ssid = Some(v.to_string());
                } else if k == "bssid" || k == "ap bssid" {
                    if let Some(mac) = normalize_mac(v) {
                        wifi_bssid = Some(mac);
                    }
                }
            }
        }
    }

    let mut gateway_ip: Option<String> = None;
    if let Some(route_out) = run_cmd_stdout("route", &["PRINT", "0.0.0.0"]) {
        for line in route_out.lines() {
            let cols: Vec<&str> = line.split_whitespace().collect();
            if cols.len() >= 3 && cols[0] == "0.0.0.0" && cols[1] == "0.0.0.0" {
                gateway_ip = Some(cols[2].to_string());
                break;
            }
        }
    }

    let mut gateway_mac: Option<String> = None;
    if let Some(ref gw) = gateway_ip {
        if let Some(arp_out) = run_cmd_stdout("arp", &["-a", gw]) {
            for line in arp_out.lines() {
                let cols: Vec<&str> = line.split_whitespace().collect();
                if cols.len() >= 2 && cols[0] == gw.as_str() {
                    gateway_mac = normalize_mac(cols[1]);
                    break;
                }
            }
        }
    }

    if wifi_bssid.is_some() || (wifi_connected && wifi_ssid.is_some()) {
        connection_type = "wifi".to_string();
    } else if local_lan_ip.is_some() {
        connection_type = "ethernet".to_string();
    }

    LocalNetworkInfo {
        local_lan_ip,
        connection_type,
        interface_name,
        wifi_ssid,
        wifi_bssid,
        gateway_ip,
        gateway_mac,
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn detect_os_network_details(local_lan_ip: Option<String>) -> LocalNetworkInfo {
    LocalNetworkInfo {
        connection_type: if local_lan_ip.is_some() {
            "ethernet".to_string()
        } else {
            "unknown".to_string()
        },
        local_lan_ip,
        interface_name: None,
        wifi_ssid: None,
        wifi_bssid: None,
        gateway_ip: None,
        gateway_mac: None,
    }
}

#[tauri::command]
pub async fn network_detect_local_network() -> AppResult<LocalNetworkInfo> {
    tokio::task::spawn_blocking(|| {
        let local_lan_ip = detect_local_lan_ip();
        detect_os_network_details(local_lan_ip)
    })
    .await
    .map_err(|e| AppError::Network(format!("Local network detection task failed: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_valid_and_unpadded_mac_addresses() {
        assert_eq!(
            normalize_mac("AA-BB-CC-11-22-33").as_deref(),
            Some("aa:bb:cc:11:22:33")
        );
        assert_eq!(
            normalize_mac("a:b:c:1:2:3").as_deref(),
            Some("0a:0b:0c:01:02:03")
        );
        assert_eq!(normalize_mac("02:00:00:00:00:00"), None);
        assert_eq!(normalize_mac("<redacted>"), None);
    }

    #[test]
    fn rejects_invalid_and_broadcast_mac_addresses() {
        assert_eq!(normalize_mac("00:00:00:00:00:00"), None);
        assert_eq!(normalize_mac("ff:ff:ff:ff:ff:ff"), None);
        assert_eq!(normalize_mac("aa:bb:cc:dd:ee"), None);
        assert_eq!(normalize_mac("zz:bb:cc:11:22:33"), None);
        assert_eq!(normalize_mac(""), None);
    }

    #[test]
    fn classifies_wifi_when_bssid_present_even_on_non_english_windows_state() {
        let has_bssid = normalize_mac("aa:bb:cc:11:22:33").is_some();
        let wifi_connected_en = false; // e.g., Indonesian Windows "Tersambung" instead of "connected"
        let conn = if has_bssid || wifi_connected_en {
            "wifi"
        } else {
            "ethernet"
        };
        assert_eq!(conn, "wifi");
    }

    #[test]
    fn serializes_geo_location_with_camel_case_fields() {
        let loc = GeoLocation {
            latitude: -6.930549,
            longitude: 109.658312,
            label: Some("Windows Location Service".into()),
            accuracy_meters: Some(22.0),
            source: "winrt".into(),
            position_source: Some("wifi".into()),
            denied: Some(false),
        };
        let json = serde_json::to_value(&loc).expect("GeoLocation should serialize");
        assert_eq!(json["accuracyMeters"], 22.0);
        assert_eq!(json["source"], "winrt");
        assert_eq!(json["positionSource"], "wifi");
        assert_eq!(json["denied"], false);
    }
}
