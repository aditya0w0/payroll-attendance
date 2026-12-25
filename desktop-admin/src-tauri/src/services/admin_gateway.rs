use std::sync::Arc;
use url::Url;

use crate::error::{AppError, AppResult};
use crate::models::{ProxyRequest, ProxyResponse};
use crate::ports::config_store::ConfigStore;
use crate::ports::http_client::ApiTransport;
use crate::ports::secret_store::SecretStore;

const SESSION_TOKEN_KEY: &str = "owner_session_token";

pub struct AdminGatewayService {
    secret_store: Arc<dyn SecretStore>,
    config_store: Arc<dyn ConfigStore>,
    transport: Arc<dyn ApiTransport>,
}

impl AdminGatewayService {
    pub fn new(
        secret_store: Arc<dyn SecretStore>,
        config_store: Arc<dyn ConfigStore>,
        transport: Arc<dyn ApiTransport>,
    ) -> Self {
        Self {
            secret_store,
            config_store,
            transport,
        }
    }

    fn validate_path(path: &str) -> AppResult<()> {
        let trimmed = path.trim();
        if !trimmed.starts_with('/')
            || trimmed.starts_with("//")
            || trimmed.chars().any(|c| c.is_control())
        {
            return Err(AppError::Api {
                status: 400,
                message: format!("Path '{trimmed}' is malformed or contains control characters."),
            });
        }

        // Only inspect the URL path segment (before `?` or `#`) for path traversal and encoded
        // slashes so legitimate query values like `?q=https%3A%2F%2Fmaps.app.goo.gl%2F...` are allowed.
        let path_only = trimmed
            .split(['?', '#'])
            .next()
            .unwrap_or(trimmed);
        let lower_path = path_only.to_ascii_lowercase();
        if path_only.contains('\\')
            || path_only.contains("..")
            || lower_path.contains("%2e")
            || lower_path.contains("%2f")
            || lower_path.contains("%5c")
        {
            return Err(AppError::Api {
                status: 400,
                message: format!(
                    "Path '{path_only}' contains disallowed characters or traversal sequences."
                ),
            });
        }

        let base = Url::parse("https://airapay.invalid")
            .map_err(|e| AppError::Config(format!("Internal gateway base error: {e}")))?;
        let resolved = base.join(trimmed).map_err(|_| AppError::Api {
            status: 400,
            message: format!("Path '{trimmed}' is malformed."),
        })?;
        if resolved.host_str() != Some("airapay.invalid") {
            return Err(AppError::Api {
                status: 400,
                message: "Path attempted cross-origin override.".into(),
            });
        }

        let norm_path = resolved.path();
        let allowed = norm_path.starts_with("/api/owner/")
            || norm_path.starts_with("/api/geo/")
            || norm_path == "/api/qr/active"
            || norm_path == "/api/time";
        if !allowed {
            return Err(AppError::Api {
                status: 403,
                message: format!("Path '{norm_path}' is outside the allowed admin gateway scope."),
            });
        }
        Ok(())
    }

    pub async fn execute(&self, request: ProxyRequest) -> AppResult<ProxyResponse> {
        Self::validate_path(&request.path)?;

        let token = self
            .secret_store
            .get_secret(SESSION_TOKEN_KEY)?
            .ok_or_else(|| AppError::Auth("Not signed in. Please authenticate first.".into()))?;

        let config = self.config_store.load()?;
        self.transport
            .request(
                &config.api_base_url,
                &request.method,
                &request.path,
                Some(&token),
                request.body,
            )
            .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gateway_blocks_encoded_path_traversal_and_cross_origin() {
        assert!(AdminGatewayService::validate_path("/api/owner/payroll?year=2026").is_ok());
        assert!(AdminGatewayService::validate_path("/api/qr/active").is_ok());
        // Legitimate encoded URLs inside query string (e.g. Google Maps links for geocode) must be allowed
        assert!(AdminGatewayService::validate_path(
            "/api/geo/geocode?q=https%3A%2F%2Fmaps.app.goo.gl%2FabCdEf1234"
        )
        .is_ok());
        assert!(AdminGatewayService::validate_path(
            "/api/geo/geocode?q=https%3A%2F%2Fwww.google.com%2Fmaps%2Fplace%2FJalan%2BA.%2BYani%2F%40-6.2%2C106.8"
        )
        .is_ok());
        assert!(AdminGatewayService::validate_path("/api/owner/%2e%2e/cron/audit-flush").is_err());
        assert!(AdminGatewayService::validate_path("/api/owner/..\\cron\\audit-flush").is_err());
        assert!(AdminGatewayService::validate_path("//evil.com/api/owner/payroll").is_err());
        assert!(AdminGatewayService::validate_path("/api/cron/audit-flush").is_err());
    }
}
