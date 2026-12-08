use std::sync::{Arc, Mutex};
use std::time::Duration;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use rand::RngCore;
use reqwest::Client;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::oneshot;
use url::Url;

use crate::error::{AppError, AppResult};
use crate::models::{AppConfig, OAuthTokens};
use crate::ports::oauth_provider::{BoxFuture, OAuthProvider};

pub const DEEP_LINK_CALLBACK_URI: &str = "airapay://callback";

/// Coordinates native OS deep-link OAuth callbacks (`airapay://callback?...`)
/// between Tauri's `on_open_url` listener and the active sign-in flow.
#[derive(Default)]
pub struct DeepLinkCallbackHub {
    pending: Mutex<Option<oneshot::Sender<String>>>,
}

impl DeepLinkCallbackHub {
    pub fn new() -> Self {
        Self {
            pending: Mutex::new(None),
        }
    }

    pub fn arm(&self) -> oneshot::Receiver<String> {
        let (tx, rx) = oneshot::channel();
        if let Ok(mut guard) = self.pending.lock() {
            *guard = Some(tx);
        }
        rx
    }

    pub fn cancel(&self) {
        if let Ok(mut guard) = self.pending.lock() {
            guard.take();
        }
    }

    pub fn deliver(&self, raw_url: String) -> bool {
        let Ok(parsed) = Url::parse(raw_url.trim()) else {
            return false;
        };
        if parsed.scheme() != "airapay"
            || parsed.host_str() != Some("callback")
            || !matches!(parsed.path(), "" | "/")
        {
            return false;
        }
        if let Ok(mut guard) = self.pending.lock() {
            if let Some(tx) = guard.take() {
                return tx.send(raw_url).is_ok();
            }
        }
        false
    }
}

pub struct Auth0GoogleProvider {
    client: Client,
    deep_link_hub: Arc<DeepLinkCallbackHub>,
    prefer_deep_link: bool,
}

#[derive(Debug, Deserialize)]
struct Auth0TokenResponse {
    access_token: String,
    id_token: Option<String>,
    expires_in: Option<u64>,
}

impl Auth0GoogleProvider {
    pub fn new(deep_link_hub: Arc<DeepLinkCallbackHub>, prefer_deep_link: bool) -> AppResult<Self> {
        let client = Client::builder()
            .timeout(Duration::from_secs(15))
            .build()
            .map_err(|e| AppError::Network(format!("Failed to build OAuth HTTP client: {e}")))?;
        Ok(Self {
            client,
            deep_link_hub,
            prefer_deep_link,
        })
    }

    fn parse_callback_code(callback_url: &Url, expected_state: &str) -> AppResult<String> {
        let mut code: Option<String> = None;
        let mut returned_state: Option<String> = None;
        let mut oauth_error: Option<String> = None;

        for (k, v) in callback_url.query_pairs() {
            match k.as_ref() {
                "code" => code = Some(v.into_owned()),
                "state" => returned_state = Some(v.into_owned()),
                "error_description" | "error" => {
                    if oauth_error.is_none() {
                        oauth_error = Some(v.into_owned());
                    }
                }
                _ => {}
            }
        }

        // Validate state FIRST before reflecting any OAuth error parameters
        if returned_state.as_deref() != Some(expected_state) {
            Err(AppError::OAuth("OAuth state mismatch. Please retry.".into()))
        } else if let Some(err_msg) = oauth_error {
            Err(AppError::OAuth(format!("Auth0 denied login: {err_msg}")))
        } else if let Some(auth_code) = code {
            Ok(auth_code)
        } else {
            Err(AppError::OAuth(
                "Authorization code missing in OAuth callback.".into(),
            ))
        }
    }

    fn escape_html(input: &str) -> String {
        let mut out = String::with_capacity(input.len());
        for ch in input.chars() {
            match ch {
                '&' => out.push_str("&amp;"),
                '<' => out.push_str("&lt;"),
                '>' => out.push_str("&gt;"),
                '"' => out.push_str("&quot;"),
                '\'' => out.push_str("&#x27;"),
                _ => out.push(ch),
            }
        }
        out
    }

    fn generate_random_base64url(byte_len: usize) -> String {
        let mut bytes = vec![0u8; byte_len];
        rand::thread_rng().fill_bytes(&mut bytes);
        URL_SAFE_NO_PAD.encode(bytes)
    }

    fn pkce_challenge(verifier: &str) -> String {
        let hash = Sha256::digest(verifier.as_bytes());
        URL_SAFE_NO_PAD.encode(hash)
    }

    fn normalize_domain(raw: &str) -> String {
        raw.trim()
            .trim_start_matches("https://")
            .trim_start_matches("http://")
            .trim_end_matches('/')
            .to_string()
    }

    fn html_response(title: &str, subtitle: &str, ok: bool) -> String {
        let badge_color = if ok { "#34C759" } else { "#FF3B30" };
        let badge_label = if ok { "Verified" } else { "Error" };
        let safe_title = Self::escape_html(title);
        let safe_subtitle = Self::escape_html(subtitle);
        format!(
            r#"<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>{safe_title}</title>
<style>
  body {{ font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif; background: #F5F5F7; color: #1D1D1F; display: grid; place-items: center; min-height: 100vh; margin: 0; }}
  .card {{ background: #FFFFFF; border: 1px solid rgba(0,0,0,0.08); border-radius: 16px; padding: 32px; max-width: 420px; text-align: center; box-shadow: 0 8px 30px rgba(0,0,0,0.06); }}
  .pill {{ display: inline-block; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; color: #FFFFFF; background: {badge_color}; margin-bottom: 14px; }}
  h1 {{ font-size: 20px; font-weight: 600; margin: 0 0 8px; letter-spacing: -0.02em; }}
  p {{ font-size: 14px; color: #6E6E73; line-height: 1.5; margin: 0; }}
</style>
</head>
<body>
  <div class="card">
    <span class="pill">{badge_label}</span>
    <h1>{safe_title}</h1>
    <p>{safe_subtitle}</p>
  </div>
</body>
</html>"#
        )
    }
}

impl OAuthProvider for Auth0GoogleProvider {
    fn authenticate_google<'a>(
        &'a self,
        config: &'a AppConfig,
        open_browser: Box<dyn FnOnce(String) -> AppResult<()> + Send + 'a>,
    ) -> BoxFuture<'a, AppResult<OAuthTokens>> {
        Box::pin(async move {
            let domain = Self::normalize_domain(&config.auth0_domain);
            let client_id = config.auth0_client_id.trim();
            if domain.is_empty() || client_id.is_empty() {
                return Err(AppError::Config(
                    "Auth0 Domain and Client ID must be configured before signing in with Google."
                        .into(),
                ));
            }

            let state = Self::generate_random_base64url(24);
            let code_verifier = Self::generate_random_base64url(32);
            let code_challenge = Self::pkce_challenge(&code_verifier);

            let (redirect_uri, loopback_listener, deep_link_rx) = if self.prefer_deep_link {
                let rx = self.deep_link_hub.arm();
                (DEEP_LINK_CALLBACK_URI.to_string(), None, Some(rx))
            } else {
                let port = if config.callback_port == 0 {
                    17845
                } else {
                    config.callback_port
                };
                let uri = format!("http://127.0.0.1:{port}/callback");
                let listener = TcpListener::bind(("127.0.0.1", port))
                    .await
                    .map_err(|e| {
                        AppError::OAuth(format!(
                            "Unable to bind local OAuth callback port {port}: {e}"
                        ))
                    })?;
                (uri, Some((port, listener)), None)
            };

            let mut auth_url = Url::parse(&format!("https://{domain}/authorize"))
                .map_err(|e| AppError::Config(format!("Invalid Auth0 domain: {e}")))?;

            {
                let mut q = auth_url.query_pairs_mut();
                q.append_pair("response_type", "code");
                q.append_pair("client_id", client_id);
                q.append_pair("redirect_uri", &redirect_uri);
                q.append_pair("scope", "openid profile email");
                q.append_pair("connection", "google-oauth2");
                q.append_pair("prompt", "select_account");
                q.append_pair("state", &state);
                q.append_pair("code_challenge", &code_challenge);
                q.append_pair("code_challenge_method", "S256");
                if let Some(audience) = &config.auth0_audience {
                    let trimmed_aud = audience.trim();
                    if !trimmed_aud.is_empty() {
                        q.append_pair("audience", trimmed_aud);
                    }
                }
            }

            if let Err(err) = open_browser(auth_url.to_string()) {
                self.deep_link_hub.cancel();
                return Err(err);
            }

            let auth_code = if let Some(rx) = deep_link_rx {
                let raw_callback = match tokio::time::timeout(Duration::from_secs(180), rx).await {
                    Ok(Ok(url_str)) => url_str,
                    Ok(Err(_)) => {
                        return Err(AppError::OAuth(
                            "Sign-in was superseded or cancelled. Please try again.".into(),
                        ));
                    }
                    Err(_) => {
                        self.deep_link_hub.cancel();
                        return Err(AppError::OAuth(
                            "Google sign-in timed out after 3 minutes.".into(),
                        ));
                    }
                };
                let callback_url = Url::parse(&raw_callback).map_err(|e| {
                    AppError::OAuth(format!("Malformed deep-link OAuth callback URL: {e}"))
                })?;
                Self::parse_callback_code(&callback_url, &state)?
            } else if let Some((port, listener)) = loopback_listener {
                let deadline = tokio::time::Instant::now() + Duration::from_secs(180);
                let validation = loop {
                    let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
                    if remaining.is_zero() {
                        break Err(AppError::OAuth(
                            "Google sign-in timed out after 3 minutes.".into(),
                        ));
                    }

                    let accept_result = tokio::time::timeout(remaining, listener.accept())
                        .await
                        .map_err(|_| {
                            AppError::OAuth("Google sign-in timed out after 3 minutes.".into())
                        })?
                        .map_err(|e| {
                            AppError::OAuth(format!("Failed to accept OAuth callback: {e}"))
                        })?;

                    let (mut socket, _) = accept_result;
                    let mut buffer = [0u8; 8192];
                    let read_len = match socket.read(&mut buffer).await {
                        Ok(n) if n > 0 => n,
                        _ => continue,
                    };
                    let raw_req = String::from_utf8_lossy(&buffer[..read_len]);
                    let first_line = raw_req.lines().next().unwrap_or("");
                    let req_path = first_line.split_whitespace().nth(1).unwrap_or("/");

                    // Ignore browser /favicon.ico or stray preconnect requests
                    if !req_path.starts_with("/callback") {
                        let not_found = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                        let _ = socket.write_all(not_found.as_bytes()).await;
                        let _ = socket.shutdown().await;
                        continue;
                    }

                    let callback_url = Url::parse(&format!("http://127.0.0.1:{port}{req_path}"))
                        .map_err(|e| {
                            AppError::OAuth(format!("Malformed OAuth callback URL: {e}"))
                        })?;

                    let result = Self::parse_callback_code(&callback_url, &state);
                    let html = match &result {
                        Ok(_) => Self::html_response(
                            "Sign-in Complete",
                            "You can close this browser tab and return to AiraPay Admin.",
                            true,
                        ),
                        Err(err) => Self::html_response("Sign-in Failed", &err.to_string(), false),
                    };

                    let http_resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Security-Policy: default-src 'none'; style-src 'unsafe-inline'\r\nX-Content-Type-Options: nosniff\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        html.len(),
                        html
                    );
                    let _ = socket.write_all(http_resp.as_bytes()).await;
                    let _ = socket.shutdown().await;
                    break result;
                };

                validation?
            } else {
                return Err(AppError::OAuth("No OAuth callback listener configured.".into()));
            };

            let token_endpoint = format!("https://{domain}/oauth/token");
            let token_res = self
                .client
                .post(&token_endpoint)
                .json(&serde_json::json!({
                    "grant_type": "authorization_code",
                    "client_id": client_id,
                    "code_verifier": code_verifier,
                    "code": auth_code,
                    "redirect_uri": redirect_uri,
                }))
                .send()
                .await
                .map_err(|e| AppError::Network(format!("Auth0 token exchange failed: {e}")))?;

            if !token_res.status().is_success() {
                let err_body = token_res.text().await.unwrap_or_default();
                return Err(AppError::OAuth(format!(
                    "Auth0 token endpoint rejected code: {err_body}"
                )));
            }

            let parsed: Auth0TokenResponse = token_res
                .json()
                .await
                .map_err(|e| AppError::OAuth(format!("Invalid Auth0 token response: {e}")))?;

            Ok(OAuthTokens {
                access_token: parsed.access_token,
                id_token: parsed.id_token,
                expires_in: parsed.expires_in,
            })
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deep_link_hub_delivers_matching_callback_and_validates_state() {
        let hub = DeepLinkCallbackHub::new();
        let mut rx = hub.arm();

        // Spoofed prefix host and unrelated path must be rejected
        assert!(!hub.deliver("airapay://callback.evil.com?code=1&state=st_xyz".to_string()));
        assert!(!hub.deliver("airapay://other?foo=bar".to_string()));
        assert!(hub.deliver("airapay://callback?code=auth_123&state=st_xyz".to_string()));

        let received = rx.try_recv().expect("expected delivered callback URL");
        let parsed = Url::parse(&received).expect("valid deep-link URL");
        let code = Auth0GoogleProvider::parse_callback_code(&parsed, "st_xyz")
            .expect("state should validate");
        assert_eq!(code, "auth_123");

        let bad_state = Auth0GoogleProvider::parse_callback_code(&parsed, "wrong_state");
        assert!(bad_state.is_err());
    }

    #[test]
    fn html_response_escapes_xss_payloads() {
        let html = Auth0GoogleProvider::html_response(
            "Sign-in Failed",
            "<script>alert('xss')</script>",
            false,
        );
        assert!(!html.contains("<script>"));
        assert!(html.contains("&lt;script&gt;alert(&#x27;xss&#x27;)&lt;/script&gt;"));
    }
}
