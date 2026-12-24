//! Códigos de error de dominio compartidos por REST y MCP (docs/api/openapi.yaml).

use std::borrow::Cow;

use axum::http::StatusCode;
use serde::Serialize;
use thiserror::Error;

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
    /// Otra petición de la misma subida está en curso (tus: 423, reintentable).
    UploadLocked,
    /// El cuerpo de un `PATCH` se detuvo o se cortó (reintentable).
    TransferInterrupted,
    /// El usuario alcanzó el máximo de subidas sin completar.
    TooManyUploads,
    /// `/mcp` ya atiende el máximo de peticiones simultáneas (reintentable).
    ServerBusy,
    /// No se pudo consultar la última versión en GitHub (reintentable).
    UpdateCheckFailed,
    Internal,
}

impl ErrorCode {
    pub fn status(self) -> StatusCode {
        match self {
            Self::InvalidInput => StatusCode::BAD_REQUEST,
            // El visor no sabe mostrarlo (ADR 0027 §1); en MCP solo cuenta el código.
            Self::UnsupportedFileType => StatusCode::UNSUPPORTED_MEDIA_TYPE,
            Self::Unauthenticated => StatusCode::UNAUTHORIZED,
            Self::Forbidden | Self::ShareReadOnly => StatusCode::FORBIDDEN,
            Self::NotFound => StatusCode::NOT_FOUND,
            Self::SetupRequired
            | Self::Conflict
            | Self::CrossDeviceOperation
            | Self::TooManyUploads => StatusCode::CONFLICT,
            Self::UploadLocked => StatusCode::LOCKED,
            Self::TransferInterrupted => StatusCode::REQUEST_TIMEOUT,
            Self::PayloadTooLarge => StatusCode::PAYLOAD_TOO_LARGE,
            Self::RangeNotSatisfiable => StatusCode::RANGE_NOT_SATISFIABLE,
            Self::LoginLocked => StatusCode::TOO_MANY_REQUESTS,
            Self::ShareUnavailable | Self::ServerBusy | Self::UpdateCheckFailed => {
                StatusCode::SERVICE_UNAVAILABLE
            }
            Self::InsufficientStorage => StatusCode::INSUFFICIENT_STORAGE,
            Self::Internal => StatusCode::INTERNAL_SERVER_ERROR,
        }
    }
}

/// Error de dominio: código común y mensaje en español sin datos internos.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
#[error("{code:?}: {message}")]
pub struct AppError {
    pub code: ErrorCode,
    pub message: Cow<'static, str>,
    /// Segundos para `Retry-After` (`LOGIN_LOCKED` y `SERVER_BUSY`).
    pub retry_after: Option<u64>,
}

impl AppError {
    pub fn new(code: ErrorCode, message: impl Into<Cow<'static, str>>) -> Self {
        Self {
            code,
            message: message.into(),
            retry_after: None,
        }
    }

    pub fn invalid(message: impl Into<Cow<'static, str>>) -> Self {
        Self::new(ErrorCode::InvalidInput, message)
    }

    pub fn unauthenticated() -> Self {
        Self::new(ErrorCode::Unauthenticated, "Inicia sesión para continuar.")
    }

    pub fn forbidden() -> Self {
        Self::new(ErrorCode::Forbidden, "No tienes permiso para esta acción.")
    }

    pub fn not_found() -> Self {
        Self::new(ErrorCode::NotFound, "No existe.")
    }

    pub fn conflict(message: impl Into<Cow<'static, str>>) -> Self {
        Self::new(ErrorCode::Conflict, message)
    }

    /// Error interno: se registra el detalle y se responde un mensaje genérico.
    pub fn internal(detail: impl std::fmt::Display) -> Self {
        tracing::error!(%detail, "error interno");
        Self::new(ErrorCode::Internal, "Error interno del servidor.")
    }
}

impl From<sqlx::Error> for AppError {
    fn from(error: sqlx::Error) -> Self {
        Self::internal(error)
    }
}

pub type AppResult<T> = Result<T, AppError>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serializes_as_screaming_snake_case() {
        let json = serde_json::to_string(&ErrorCode::CrossDeviceOperation).expect("serializa");
        assert_eq!(json, "\"CROSS_DEVICE_OPERATION\"");
    }
}
