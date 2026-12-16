use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    pub api_base_url: String,
    pub auth0_domain: String,
    pub auth0_client_id: String,
    pub auth0_audience: Option<String>,
    pub callback_port: u16,
}

pub const DEFAULT_PRODUCTION_API_URL: &str = "https://airapay-app.vercel.app";

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            api_base_url: option_env!("AIRAPAY_API_BASE_URL")
                .unwrap_or(DEFAULT_PRODUCTION_API_URL)
                .to_string(),
            auth0_domain: "airapay-accounts.jp.auth0.com".to_string(),
            auth0_client_id: "k1KXeVmNpayUBHnA4SghE1Gd2re9OT1i".to_string(),
            auth0_audience: None,
            callback_port: 17845,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminUser {
    pub id: String,
    pub email: String,
    pub username: String,
    pub role: String,
    pub name: Option<String>,
    pub picture: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingActivation {
    pub activation_token: String,
    pub email: String,
    pub name: Option<String>,
    pub picture: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthSession {
    pub authenticated: bool,
    pub user: Option<AdminUser>,
    pub provider: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pending_activation: Option<PendingActivation>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OAuthTokens {
    pub access_token: String,
    pub id_token: Option<String>,
    pub expires_in: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyRequest {
    pub method: String,
    pub path: String,
    pub body: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyResponse {
    pub status: u16,
    pub data: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub available: bool,
    pub current_version: String,
    pub channel: String,
    pub version: Option<String>,
    pub notes: Option<String>,
    pub pub_date: Option<String>,
    pub release_url: Option<String>,
    pub can_auto_install: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgressEvent {
    pub downloaded: usize,
    pub total: Option<u64>,
}
