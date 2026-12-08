use std::future::Future;
use std::pin::Pin;
use serde_json::Value;
use crate::error::AppResult;
use crate::models::ProxyResponse;

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// Trait abstracting HTTP transport to the CyberGuard backend API.
pub trait ApiTransport: Send + Sync {
    fn request<'a>(
        &'a self,
        base_url: &'a str,
        method: &'a str,
        path: &'a str,
        bearer_token: Option<&'a str>,
        body: Option<Value>,
    ) -> BoxFuture<'a, AppResult<ProxyResponse>>;
}
