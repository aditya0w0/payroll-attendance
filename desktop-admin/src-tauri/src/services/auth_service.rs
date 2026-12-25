use std::fs;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;
use base64::{engine::general_purpose::STANDARD, Engine as _};
use reqwest::{redirect::Policy, Client};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use url::Url;

use crate::error::{AppError, AppResult};
use crate::models::{AdminUser, AppConfig, AuthSession, PendingActivation};
use crate::ports::config_store::ConfigStore;
use crate::ports::http_client::ApiTransport;
use crate::ports::oauth_provider::OAuthProvider;
use crate::ports::secret_store::SecretStore;

const SESSION_TOKEN_KEY: &str = "owner_session_token";
const AUTH_PROVIDER_KEY: &str = "owner_auth_provider";
const PROFILE_NAME_KEY: &str = "owner_profile_name";
const PROFILE_PICTURE_KEY: &str = "owner_profile_picture";

#[derive(Debug, Clone, Serialize, Deserialize)]
struct CachedProfile {
    name: Option<String>,
    picture: Option<String>,
}

pub struct AuthService {
    secret_store: Arc<dyn SecretStore>,
    config_store: Arc<dyn ConfigStore>,
    oauth_provider: Arc<dyn OAuthProvider>,
    transport: Arc<dyn ApiTransport>,
    profile_path: PathBuf,
}

impl AuthService {
    pub fn new(
        secret_store: Arc<dyn SecretStore>,
        config_store: Arc<dyn ConfigStore>,
        oauth_provider: Arc<dyn OAuthProvider>,
        transport: Arc<dyn ApiTransport>,
        config_dir: PathBuf,
    ) -> Self {
        Self {
            secret_store,
            config_store,
            oauth_provider,
            transport,
            profile_path: config_dir.join("profile.json"),
        }
    }

    async fn fetch_avatar_as_data_uri(url: &str) -> Option<String> {
        let trimmed = url.trim();
        let parsed = Url::parse(trimmed).ok()?;
        // Require HTTPS and reject localhost / IP literals (SSRF defense)
        if parsed.scheme() != "https" || !parsed.username().is_empty() || parsed.password().is_some() {
            return None;
        }
        let host = parsed.host_str()?.to_ascii_lowercase();
        if host == "localhost"
            || host.ends_with(".local")
            || host.ends_with(".internal")
            || host.parse::<std::net::IpAddr>().is_ok()
        {
            return None;
        }
        let client = Client::builder()
            .timeout(Duration::from_secs(5))
            .redirect(Policy::none())
            .user_agent("AiraPayAdminDesktop/1.0")
            .build()
            .ok()?;
        let resp = client.get(parsed).send().await.ok()?;
        if !resp.status().is_success() {
            return None;
        }
        let content_type = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .split(';')
            .next()
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        // Strict raster image allowlist (blocks image/svg+xml & text/html)
        if !matches!(
            content_type.as_str(),
            "image/jpeg" | "image/png" | "image/webp" | "image/gif"
        ) {
            return None;
        }
        let bytes = resp.bytes().await.ok()?;
        if bytes.is_empty() || bytes.len() > 2 * 1024 * 1024 {
            return None;
        }
        Some(format!("data:{content_type};base64,{}", STANDARD.encode(bytes)))
    }

    fn save_cached_profile(&self, name: &Option<String>, picture: &Option<String>) {
        if let Some(parent) = self.profile_path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let profile = CachedProfile {
            name: name.clone(),
            picture: picture.clone(),
        };
        if let Ok(json_str) = serde_json::to_string(&profile) {
            let _ = fs::write(&self.profile_path, json_str);
        }
    }

    fn load_cached_profile(&self) -> Option<CachedProfile> {
        let raw = fs::read_to_string(&self.profile_path).ok()?;
        serde_json::from_str::<CachedProfile>(&raw).ok()
    }

    fn delete_cached_profile(&self) {
        let _ = fs::remove_file(&self.profile_path);
    }

    pub fn get_config(&self) -> AppResult<AppConfig> {
        self.config_store.load()
    }

    pub fn save_config(&self, config: AppConfig) -> AppResult<AppConfig> {
        let mut normalized = config;
        normalized.api_base_url = normalized
            .api_base_url
            .trim()
            .trim_end_matches('/')
            .to_string();
        let parsed_api = Url::parse(&normalized.api_base_url)
            .map_err(|e| AppError::Config(format!("Invalid API Base URL: {e}")))?;
        if !matches!(parsed_api.scheme(), "http" | "https")
            || parsed_api.host_str().is_none()
            || !parsed_api.username().is_empty()
            || parsed_api.password().is_some()
            || parsed_api.query().is_some()
            || parsed_api.fragment().is_some()
        {
            return Err(AppError::Config(
                "API Base URL must be a clean HTTP(S) origin without credentials or query parameters.".into(),
            ));
        }

        normalized.auth0_domain = normalized
            .auth0_domain
            .trim()
            .trim_start_matches("https://")
            .trim_start_matches("http://")
            .trim_end_matches('/')
            .to_string();
        if !normalized.auth0_domain.is_empty()
            && (!normalized
                .auth0_domain
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
                || normalized.auth0_domain.contains(".."))
        {
            return Err(AppError::Config(
                "Auth0 domain must be a valid bare hostname (e.g. airapay-accounts.jp.auth0.com).".into(),
            ));
        }
        normalized.auth0_client_id = normalized.auth0_client_id.trim().to_string();
        if normalized.callback_port == 0 {
            normalized.callback_port = 17845;
        }
        self.config_store.save(&normalized)?;
        Ok(normalized)
    }

    async fn complete_google_session(&self, data: &Value) -> AppResult<AuthSession> {
        let session_token = data
            .get("token")
            .and_then(|v| v.as_str())
            .ok_or_else(|| {
                AppError::Auth("Backend did not return a valid session token.".into())
            })?;

        let mut user = Self::parse_user_from_value(data.get("user").unwrap_or(&Value::Null))?;

        if !matches!(user.role.as_str(), "OWNER" | "MANAGER") {
            return Err(AppError::Auth(
                "Only Owner or delegated Manager accounts may access Zulkan Admin Desktop.".into(),
            ));
        }

        if let Some(pic_url) = user.picture.clone() {
            if let Some(data_uri) = Self::fetch_avatar_as_data_uri(&pic_url).await {
                user.picture = Some(data_uri);
            }
        }

        self.secret_store.save_secret(SESSION_TOKEN_KEY, session_token)?;
        self.secret_store.save_secret(AUTH_PROVIDER_KEY, "auth0_google")?;
        if let Some(name) = &user.name {
            let _ = self.secret_store.save_secret(PROFILE_NAME_KEY, name);
        }
        if let Some(picture) = &user.picture {
            let _ = self.secret_store.save_secret(PROFILE_PICTURE_KEY, picture);
        }
        self.save_cached_profile(&user.name, &user.picture);

        Ok(AuthSession {
            authenticated: true,
            user: Some(user),
            provider: Some("auth0_google".to_string()),
            pending_activation: None,
        })
    }

    pub async fn login_with_auth0_google<'a>(
        &self,
        open_browser: Box<dyn FnOnce(String) -> AppResult<()> + Send + 'a>,
    ) -> AppResult<AuthSession> {
        let config = self.config_store.load()?;
        let tokens = self
            .oauth_provider
            .authenticate_google(&config, open_browser)
            .await?;

        let exchange_res = self
            .transport
            .request(
                &config.api_base_url,
                "POST",
                "/api/auth/auth0/exchange",
                None,
                Some(json!({
                    "accessToken": tokens.access_token,
                    "idToken": tokens.id_token,
                    "deviceName": "AiraPay Admin Desktop"
                })),
            )
            .await?;

        if exchange_res
            .data
            .get("activationRequired")
            .and_then(|v| v.as_bool())
            == Some(true)
        {
            let activation_token = exchange_res
                .data
                .get("activationToken")
                .and_then(|v| v.as_str())
                .ok_or_else(|| AppError::Auth("Missing activation token from server.".into()))?
                .to_string();
            let profile = exchange_res
                .data
                .get("pendingProfile")
                .unwrap_or(&Value::Null);
            let email = profile
                .get("email")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let name = profile
                .get("name")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let mut picture = profile
                .get("picture")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());

            if let Some(pic_url) = picture.clone() {
                if let Some(data_uri) = Self::fetch_avatar_as_data_uri(&pic_url).await {
                    picture = Some(data_uri);
                }
            }

            return Ok(AuthSession {
                authenticated: false,
                user: None,
                provider: Some("auth0_google".to_string()),
                pending_activation: Some(PendingActivation {
                    activation_token,
                    email,
                    name,
                    picture,
                }),
            });
        }

        self.complete_google_session(&exchange_res.data).await
    }

    pub async fn activate_owner_with_code(
        &self,
        activation_token: String,
        activation_code: String,
    ) -> AppResult<AuthSession> {
        let config = self.config_store.load()?;
        let res = self
            .transport
            .request(
                &config.api_base_url,
                "POST",
                "/api/auth/auth0/activate",
                None,
                Some(json!({
                    "activationToken": activation_token.trim(),
                    "activationCode": activation_code.trim(),
                    "deviceName": "AiraPay Admin Desktop"
                })),
            )
            .await?;

        self.complete_google_session(&res.data).await
    }

    pub async fn login_with_credentials(
        &self,
        identifier: String,
        password: String,
    ) -> AppResult<AuthSession> {
        let config = self.config_store.load()?;
        let res = self
            .transport
            .request(
                &config.api_base_url,
                "POST",
                "/api/auth/login",
                None,
                Some(json!({
                    "identifier": identifier.trim(),
                    "password": password,
                    "deviceFingerprint": "tauri_admin_desktop",
                    "deviceName": "AiraPay Admin Desktop"
                })),
            )
            .await?;

        let session_token = res
            .data
            .get("token")
            .and_then(|v| v.as_str())
            .ok_or_else(|| AppError::Auth("Login response missing session token.".into()))?;

        let user = Self::parse_user_from_value(res.data.get("user").unwrap_or(&Value::Null))?;
        if !matches!(user.role.as_str(), "OWNER" | "MANAGER") {
            return Err(AppError::Auth(
                "Only Owner or delegated Manager accounts may access Zulkan Admin Desktop.".into(),
            ));
        }

        self.secret_store.save_secret(SESSION_TOKEN_KEY, session_token)?;
        self.secret_store.save_secret(AUTH_PROVIDER_KEY, "credentials")?;

        Ok(AuthSession {
            authenticated: true,
            user: Some(user),
            provider: Some("credentials".to_string()),
            pending_activation: None,
        })
    }

    pub async fn restore_session(&self) -> AppResult<AuthSession> {
        let Some(token) = self.secret_store.get_secret(SESSION_TOKEN_KEY)? else {
            return Ok(AuthSession {
                authenticated: false,
                user: None,
                provider: None,
                pending_activation: None,
            });
        };

        let config = self.config_store.load()?;
        let me_result = self
            .transport
            .request(&config.api_base_url, "GET", "/api/auth/me", Some(&token), None)
            .await;

        match me_result {
            Ok(resp) => {
                let mut user =
                    Self::parse_user_from_value(resp.data.get("user").unwrap_or(&Value::Null))?;
                if !matches!(user.role.as_str(), "OWNER" | "MANAGER") {
                    let _ = self.secret_store.delete_secret(SESSION_TOKEN_KEY);
                    return Ok(AuthSession {
                        authenticated: false,
                        user: None,
                        provider: None,
                        pending_activation: None,
                    });
                }
                let cached_profile = self.load_cached_profile();
                if user.name.is_none() {
                    user.name = cached_profile
                        .as_ref()
                        .and_then(|p| p.name.clone())
                        .or_else(|| self.secret_store.get_secret(PROFILE_NAME_KEY).ok().flatten());
                }
                if user.picture.is_none() {
                    user.picture = cached_profile
                        .and_then(|p| p.picture)
                        .or_else(|| self.secret_store.get_secret(PROFILE_PICTURE_KEY).ok().flatten());
                }
                let provider = self
                    .secret_store
                    .get_secret(AUTH_PROVIDER_KEY)
                    .ok()
                    .flatten();
                Ok(AuthSession {
                    authenticated: true,
                    user: Some(user),
                    provider,
                    pending_activation: None,
                })
            }
            Err(AppError::Api { status: 401 | 403, .. }) => {
                let _ = self.secret_store.delete_secret(SESSION_TOKEN_KEY);
                let _ = self.secret_store.delete_secret(AUTH_PROVIDER_KEY);
                Ok(AuthSession {
                    authenticated: false,
                    user: None,
                    provider: None,
                    pending_activation: None,
                })
            }
            Err(e) => Err(e),
        }
    }

    pub async fn logout(&self) -> AppResult<()> {
        if let Ok(Some(token)) = self.secret_store.get_secret(SESSION_TOKEN_KEY) {
            if let Ok(config) = self.config_store.load() {
                let _ = self
                    .transport
                    .request(
                        &config.api_base_url,
                        "POST",
                        "/api/auth/logout",
                        Some(&token),
                        None,
                    )
                    .await;
            }
        }
        self.secret_store.delete_secret(SESSION_TOKEN_KEY)?;
        self.secret_store.delete_secret(AUTH_PROVIDER_KEY)?;
        let _ = self.secret_store.delete_secret(PROFILE_NAME_KEY);
        let _ = self.secret_store.delete_secret(PROFILE_PICTURE_KEY);
        self.delete_cached_profile();
        Ok(())
    }

    fn parse_user_from_value(val: &Value) -> AppResult<AdminUser> {
        let id = val
            .get("id")
            .and_then(|v| v.as_str())
            .ok_or_else(|| AppError::Auth("Invalid user payload (missing id)".into()))?
            .to_string();
        let email = val
            .get("email")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let username = val
            .get("username")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let role = val
            .get("role")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let name = val
            .get("name")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let picture = val
            .get("picture")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());

        Ok(AdminUser {
            id,
            email,
            username,
            role,
            name,
            picture,
        })
    }
}
