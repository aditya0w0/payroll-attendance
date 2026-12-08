use std::path::PathBuf;
use std::sync::Arc;

use crate::adapters::auth0_google::{Auth0GoogleProvider, DeepLinkCallbackHub};
use crate::adapters::file_config_store::FileConfigStore;
use crate::adapters::keychain_store::KeychainSecretStore;
use crate::adapters::reqwest_transport::ReqwestApiTransport;
use crate::error::AppResult;
use crate::ports::config_store::ConfigStore;
use crate::ports::http_client::ApiTransport;
use crate::ports::oauth_provider::OAuthProvider;
use crate::ports::secret_store::SecretStore;
use crate::services::admin_gateway::AdminGatewayService;
use crate::services::auth_service::AuthService;

pub struct AppContainer {
    pub auth_service: Arc<AuthService>,
    pub admin_gateway: Arc<AdminGatewayService>,
}

impl AppContainer {
    pub fn build(
        config_dir: PathBuf,
        deep_link_hub: Arc<DeepLinkCallbackHub>,
    ) -> AppResult<Self> {
        let secret_store: Arc<dyn SecretStore> = Arc::new(KeychainSecretStore::new(
            "com.airapay.admin",
            config_dir.clone(),
        ));
        let config_store: Arc<dyn ConfigStore> = Arc::new(FileConfigStore::new(config_dir.clone()));
        let prefer_deep_link = !cfg!(debug_assertions)
            || std::env::var("AIRAPAY_USE_DEEP_LINK").as_deref() == Ok("1");
        let oauth_provider: Arc<dyn OAuthProvider> =
            Arc::new(Auth0GoogleProvider::new(deep_link_hub, prefer_deep_link)?);
        let transport: Arc<dyn ApiTransport> = Arc::new(ReqwestApiTransport::new()?);

        let auth_service = Arc::new(AuthService::new(
            Arc::clone(&secret_store),
            Arc::clone(&config_store),
            Arc::clone(&oauth_provider),
            Arc::clone(&transport),
            config_dir,
        ));

        let admin_gateway = Arc::new(AdminGatewayService::new(
            Arc::clone(&secret_store),
            Arc::clone(&config_store),
            Arc::clone(&transport),
        ));

        Ok(Self {
            auth_service,
            admin_gateway,
        })
    }
}
