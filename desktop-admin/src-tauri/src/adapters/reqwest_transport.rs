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

fn is_retryable_status(status: u16) -> bool {
    matches!(status, 408 | 429 | 502 | 503 | 504)
}

fn retry_delay_ms(attempt: usize) -> u64 {
    match attempt {
        0 => 300,
        1 => 850,
        _ => 1600,
    }
}

impl ReqwestApiTransport {
    pub fn new() -> AppResult<Self> {
        let client = Client::builder()
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(12))
            .tcp_keepalive(Duration::from_secs(30))
            .pool_idle_timeout(Duration::from_secs(90))
            .pool_max_idle_per_host(8)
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
                return Err(AppError::Config("Blocked cross-origin API request.".into()));
            }
            let url = resolved_url.to_string();

            let parsed_method = Method::from_bytes(method.to_uppercase().as_bytes())
                .map_err(|_| AppError::Config(format!("Unsupported HTTP method: {method}")))?;
            let is_idempotent = matches!(parsed_method, Method::GET | Method::HEAD);
            let max_attempts: usize = if is_idempotent { 3 } else { 2 };

            let mut last_err: Option<AppError> = None;

            for attempt in 0..max_attempts {
                let mut req = self.client.request(parsed_method.clone(), &url);
                req = req.header("Accept", "application/json");
                if let Some(token) = bearer_token {
                    req = req.bearer_auth(token);
                }
                if let Some(ref payload) = body {
                    req = req.json(payload);
                }

                let resp = match req.send().await {
                    Ok(r) => r,
                    Err(e) => {
                        // Retry idempotent requests on any transient failure; retry writes ONLY if TCP connect failed before bytes left
                        let can_retry = attempt + 1 < max_attempts
                            && (is_idempotent && (e.is_timeout() || e.is_connect() || e.is_request())
                                || (!is_idempotent && e.is_connect()));
                        last_err = Some(AppError::Network(format!(
                            "Request to {normalized_path} failed: {e}"
                        )));
                        if can_retry {
                            tokio::time::sleep(Duration::from_millis(retry_delay_ms(attempt))).await;
                            continue;
                        }
                        return Err(last_err.unwrap());
                    }
                };

                let status = resp.status().as_u16();
                if is_idempotent && is_retryable_status(status) && attempt + 1 < max_attempts {
                    tokio::time::sleep(Duration::from_millis(retry_delay_ms(attempt))).await;
                    continue;
                }

                let text = match resp.text().await {
                    Ok(t) => t,
                    Err(e) => {
                        let can_retry = is_idempotent && attempt + 1 < max_attempts;
                        last_err = Some(AppError::Network(format!(
                            "Failed to read response body: {e}"
                        )));
                        if can_retry {
                            tokio::time::sleep(Duration::from_millis(retry_delay_ms(attempt))).await;
                            continue;
                        }
                        return Err(last_err.unwrap());
                    }
                };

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

                return Ok(ProxyResponse { status, data });
            }

            Err(last_err.unwrap_or_else(|| AppError::Network("Request exhausted retries.".into())))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_transient_http_statuses_for_bad_connection_retry() {
        assert!(is_retryable_status(408));
        assert!(is_retryable_status(429));
        assert!(is_retryable_status(502));
        assert!(is_retryable_status(503));
        assert!(is_retryable_status(504));
        assert!(!is_retryable_status(400));
        assert!(!is_retryable_status(401));
        assert!(!is_retryable_status(403));
        assert!(!is_retryable_status(404));
        assert!(!is_retryable_status(409));
    }

    #[test]
    fn computes_bounded_exponential_backoff_delays() {
        assert_eq!(retry_delay_ms(0), 300);
        assert_eq!(retry_delay_ms(1), 850);
        assert_eq!(retry_delay_ms(2), 1600);
    }
}
