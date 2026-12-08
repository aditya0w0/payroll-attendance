use serde::Serialize;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum AppError {
    #[error("Configuration error: {0}")]
    Config(String),

    #[error("Network error: {0}")]
    Network(String),

    #[error("Authentication error: {0}")]
    Auth(String),

    #[error("OAuth error: {0}")]
    OAuth(String),

    #[error("Keychain error: {0}")]
    Keychain(String),

    #[error("API error ({status}): {message}")]
    Api { status: u16, message: String },

    #[error("I/O error: {0}")]
    Io(String),
}

#[derive(Debug, Serialize)]
struct SerializedError {
    code: &'static str,
    message: String,
    retryable: bool,
    status: Option<u16>,
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        let (code, retryable, status) = match self {
            AppError::Config(_) => ("CONFIG_ERROR", false, None),
            AppError::Network(_) => ("NETWORK_ERROR", true, None),
            AppError::Auth(_) => ("AUTH_ERROR", false, Some(401)),
            AppError::OAuth(_) => ("OAUTH_ERROR", true, None),
            AppError::Keychain(_) => ("KEYCHAIN_ERROR", false, None),
            AppError::Api { status, .. } => ("API_ERROR", *status >= 500, Some(*status)),
            AppError::Io(_) => ("IO_ERROR", false, None),
        };

        SerializedError {
            code,
            message: self.to_string(),
            retryable,
            status,
        }
        .serialize(serializer)
    }
}

pub type AppResult<T> = Result<T, AppError>;
