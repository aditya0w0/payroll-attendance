use std::future::Future;
use std::pin::Pin;
use crate::error::AppResult;
use crate::models::{AppConfig, OAuthTokens};

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// Trait abstracting an OAuth2/PKCE social authentication provider.
pub trait OAuthProvider: Send + Sync {
    fn authenticate_google<'a>(
        &'a self,
        config: &'a AppConfig,
        open_browser: Box<dyn FnOnce(String) -> AppResult<()> + Send + 'a>,
    ) -> BoxFuture<'a, AppResult<OAuthTokens>>;
}
