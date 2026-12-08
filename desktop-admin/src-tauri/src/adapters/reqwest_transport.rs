use std::time::Duration;
use reqwest::{redirect::Policy, Client, Method};
use serde_json::{json, Value};
use url::Url;
use crate::error::{AppError, AppResult};
use crate::models::ProxyResponse;
use crate::ports::http_client::{ApiTransport, BoxFuture};

pub struct ReqwestApiTransport {
    client: Client,
}

impl ReqwestApiTransport {
    pub fn new() -> AppResult<Self> {
        let client = Client::builder()
            .timeout(Duration::from_secs(15))
            // Disable redirects to prevent Bearer token exfiltration to untrusted hosts
            .redirect(Policy::none())
            .user_agent("AiraPayAdminDesktop/1.0")
            .build()
            .map_err(|e| AppError::Network(format!("Failed to build HTTP client: {e}")))?;
        Ok(Self { client })
    }
}

impl ApiTransport for ReqwestApiTransport {
    fn request<'a>(
        &'a self,
        base_url: &'a str,
        method: &'a str,
        path: &'a str,
        bearer_token: Option<&'a str>,
        body: Option<Value>,
    ) -> BoxFuture<'a, AppResult<ProxyResponse>> {
        Box::pin(async move {
            let trimmed_base = base_url.trim().trim_end_matches('/');
            if trimmed_base.is_empty() {
                return Err(AppError::Config("API Base URL is not configured.".into()));
            }
            let parsed_base = Url::parse(trimmed_base)
                .map_err(|e| AppError::Config(format!("Invalid API Base URL: {e}")))?;
            if !matches!(parsed_base.scheme(), "http" | "https") || parsed_base.host_str().is_none() {
                return Err(AppError::Config("API Base URL must be a valid HTTP(S) URL.".into()));
            }
            let normalized_path = if path.starts_with('/') {
                path.to_string()
            } else {
                format!("/{path}")
            };
            let resolved_url = parsed_base
                .join(&normalized_path)
                .map_err(|e| AppError::Config(format!("Invalid request path: {e}")))?;
            if resolved_url.origin() != parsed_base.origin() {
                return Err(AppError::Auth("Blocked cross-origin API request.".into()));
            }
            let url = resolved_url.to_string();

            let parsed_method = Method::from_bytes(method.to_uppercase().as_bytes())
                .map_err(|_| AppError::Config(format!("Unsupported HTTP method: {method}")))?;

            let mut req = self.client.request(parsed_method, &url);
            req = req.header("Accept", "application/json");
            if let Some(token) = bearer_token {
                req = req.bearer_auth(token);
            }
            if let Some(payload) = body {
                req = req.json(&payload);
            }

            let resp = req
                .send()
                .await
                .map_err(|e| AppError::Network(format!("Request to {normalized_path} failed: {e}")))?;

            let status = resp.status().as_u16();
            let text = resp
                .text()
                .await
                .map_err(|e| AppError::Network(format!("Failed to read response body: {e}")))?;

            let data: Value = if text.trim().is_empty() {
                json!({})
            } else {
                serde_json::from_str(&text).unwrap_or_else(|_| json!({ "raw": text }))
            };

            if status >= 400 {
                let message = data
                    .get("error")
                    .and_then(|v| v.as_str())
                    .or_else(|| data.get("message").and_then(|v| v.as_str()))
                    .unwrap_or("Server returned an error")
                    .to_string();
                return Err(AppError::Api { status, message });
            }

            Ok(ProxyResponse { status, data })
        })
    }
}
