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
        let lower = trimmed.to_ascii_lowercase();
        if !trimmed.starts_with('/')
            || trimmed.starts_with("//")
            || trimmed.contains('\\')
            || trimmed.contains("..")
            || lower.contains("%2e")
            || lower.contains("%2f")
            || lower.contains("%5c")
            || trimmed.chars().any(|c| c.is_control())
        {
            return Err(AppError::Auth(format!(
                "Path '{trimmed}' contains disallowed characters or traversal sequences."
            )));
        }

        let base = Url::parse("https://airapay.invalid")
            .map_err(|e| AppError::Config(format!("Internal gateway base error: {e}")))?;
        let resolved = base.join(trimmed).map_err(|_| {
            AppError::Auth(format!("Path '{trimmed}' is malformed."))
        })?;
        if resolved.host_str() != Some("airapay.invalid") {
            return Err(AppError::Auth("Path attempted cross-origin override.".into()));
        }

        let norm_path = resolved.path();
        let allowed = norm_path.starts_with("/api/owner/")
            || norm_path.starts_with("/api/geo/")
            || norm_path == "/api/qr/active"
            || norm_path == "/api/time";
        if !allowed {
            return Err(AppError::Auth(format!(
                "Path '{norm_path}' is outside the allowed admin gateway scope."
            )));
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
        assert!(AdminGatewayService::validate_path("/api/owner/%2e%2e/cron/audit-flush").is_err());
        assert!(AdminGatewayService::validate_path("/api/owner/..\\cron\\audit-flush").is_err());
        assert!(AdminGatewayService::validate_path("//evil.com/api/owner/payroll").is_err());
        assert!(AdminGatewayService::validate_path("/api/cron/audit-flush").is_err());
    }
}
