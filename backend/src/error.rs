//! Códigos de error de dominio compartidos por REST y MCP (docs/api/openapi.yaml).

use axum::http::StatusCode;
use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ErrorCode {
    InvalidInput,
    SetupRequired,
    Unauthenticated,
    Forbidden,
    NotFound,
    Conflict,
    ShareReadOnly,
    PayloadTooLarge,
    RangeNotSatisfiable,
    LoginLocked,
    ShareUnavailable,
    InsufficientStorage,
    CrossDeviceOperation,
    UnsupportedFileType,
    Internal,
}

impl ErrorCode {
    pub fn status(self) -> StatusCode {
        match self {
            Self::InvalidInput | Self::UnsupportedFileType => StatusCode::BAD_REQUEST,
            Self::Unauthenticated => StatusCode::UNAUTHORIZED,
            Self::Forbidden | Self::ShareReadOnly => StatusCode::FORBIDDEN,
            Self::NotFound => StatusCode::NOT_FOUND,
            Self::SetupRequired | Self::Conflict | Self::CrossDeviceOperation => {
                StatusCode::CONFLICT
            }
            Self::PayloadTooLarge => StatusCode::PAYLOAD_TOO_LARGE,
            Self::RangeNotSatisfiable => StatusCode::RANGE_NOT_SATISFIABLE,
            Self::LoginLocked => StatusCode::TOO_MANY_REQUESTS,
            Self::ShareUnavailable => StatusCode::SERVICE_UNAVAILABLE,
            Self::InsufficientStorage => StatusCode::INSUFFICIENT_STORAGE,
            Self::Internal => StatusCode::INTERNAL_SERVER_ERROR,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serializes_as_screaming_snake_case() {
        let json = serde_json::to_string(&ErrorCode::CrossDeviceOperation).expect("serializa");
        assert_eq!(json, "\"CROSS_DEVICE_OPERATION\"");
    }
}
