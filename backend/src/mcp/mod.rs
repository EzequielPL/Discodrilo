//! Adaptador MCP en `/mcp` (Streamable HTTP, rmcp) con las diez herramientas de
//! RF-11. Sin lógica propia: llama a los servicios de dominio.
//! Ver skill `discodrilo-herramienta-mcp`, docs/api/mcp.md y ADR 0028.
//!
//! - **Sin estado** (ADR 0028 §1): `rmcp` sin sesiones (`legacy_session_mode =
//!   false`, `NeverSessionManager`) y con respuestas JSON (`json_response`); cada
//!   petición se autentica sola. `GET` y `DELETE` responden 405.
//! - **Antes de rmcp**, el middleware [`guard`] comprueba en este orden: `Origin`
//!   del propio host (403), primer arranque (`SETUP_REQUIRED`), `Authorization:
//!   Bearer` con un token activo (401 con `WWW-Authenticate: Bearer`; la cookie de
//!   sesión nunca vale), cuerpo de como mucho [`MAX_BODY_BYTES`] (413) y un turno
//!   de los [`MAX_CONCURRENT_REQUESTS`] (si no llega en [`SLOT_WAIT`], 503
//!   `SERVER_BUSY` con `Retry-After`). El `Principal` del dueño del token viaja en
//!   las extensiones de la petición, que rmcp entrega a las herramientas.
//! - Todas las respuestas de `/mcp`, también las de error del middleware y de rmcp,
//!   llevan `Cache-Control: no-store`.
//! - Las comprobaciones de `Host` y `Origin` de rmcp se desactivan: las sustituye
//!   la de [`guard`], que entiende `X-Forwarded-Host` de los proxies de confianza.
//!   `Host` no se restringe: solo vale el Bearer, así que un DNS rebinding no
//!   consigue nada (ADR 0028 §15).

mod tools;

use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::Arc;
use std::time::Duration;

use axum::extract::{ConnectInfo, Request, State};
use axum::http::header::{
    AUTHORIZATION, CACHE_CONTROL, CONTENT_LENGTH, HOST, ORIGIN, WWW_AUTHENTICATE,
};
use axum::http::{HeaderMap, HeaderValue};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::Router;
use rmcp::transport::streamable_http_server::session::never::NeverSessionManager;
use rmcp::transport::{StreamableHttpServerConfig, StreamableHttpService};
use tokio::sync::{OwnedSemaphorePermit, Semaphore};

use crate::auth::{self, network, tokens};
use crate::error::{AppError, ErrorCode};
use crate::AppState;

pub use tools::{McpServer, TOOL_NAMES};

/// Cuerpo máximo de una petición: 16 MiB, para 10 MB en base64 más el sobre
/// JSON-RPC (docs/api/mcp.md).
pub const MAX_BODY_BYTES: usize = 16 * 1024 * 1024;
/// Peticiones `/mcp` atendidas a la vez en todo el servidor (ADR 0028 §11).
pub const MAX_CONCURRENT_REQUESTS: usize = 8;
/// Espera máxima por un turno antes de responder 503 `SERVER_BUSY`.
pub const SLOT_WAIT: Duration = Duration::from_secs(5);
/// `Retry-After` (segundos) de `SERVER_BUSY`.
const BUSY_RETRY_AFTER: u64 = 5;

/// Ruta `/mcp` con su middleware de acceso.
pub fn router(state: AppState) -> Router<AppState> {
    let config = StreamableHttpServerConfig::default()
        .with_legacy_session_mode(false)
        .with_json_response(true)
        .with_sse_keep_alive(None)
        .disable_allowed_hosts()
        .disable_allowed_origins()
        .with_max_request_body_bytes(MAX_BODY_BYTES);
    let tools = McpServer::tools();
    let server_state = state.clone();
    let service = StreamableHttpService::new(
        move || Ok(McpServer::new(server_state.clone(), tools.clone())),
        Arc::new(NeverSessionManager::default()),
        config,
    );
    Router::new()
        .route_service("/mcp", service)
        .route_layer(middleware::from_fn_with_state(state, guard))
}

fn header<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get(name).and_then(|v| v.to_str().ok())
}

/// Secreto de `Authorization: Bearer <token>` (esquema sin distinguir mayúsculas).
fn bearer(headers: &HeaderMap) -> Option<&str> {
    let value = header(headers, AUTHORIZATION.as_str())?.trim();
    let (scheme, token) = value.split_once(' ')?;
    let token = token.trim();
    (scheme.eq_ignore_ascii_case("bearer") && !token.is_empty()).then_some(token)
}

/// 401 con `WWW-Authenticate: Bearer`.
fn unauthorized() -> Response {
    let mut response = AppError::new(
        ErrorCode::Unauthenticated,
        "Falta un token MCP válido (Authorization: Bearer).",
    )
    .into_response();
    response.headers_mut().insert(
        WWW_AUTHENTICATE,
        HeaderValue::from_static("Bearer realm=\"discodrilo\""),
    );
    response
}

/// Turno de `slots`, esperando como mucho `wait`; si no llega, 503 `SERVER_BUSY`
/// con `Retry-After`.
pub async fn acquire_slot(
    slots: &Arc<Semaphore>,
    wait: Duration,
) -> Result<OwnedSemaphorePermit, Response> {
    match tokio::time::timeout(wait, slots.clone().acquire_owned()).await {
        Ok(Ok(permit)) => Ok(permit),
        Ok(Err(error)) => Err(AppError::internal(error).into_response()),
        Err(_) => {
            let mut error = AppError::new(
                ErrorCode::ServerBusy,
                "El servidor MCP está atendiendo demasiadas peticiones; inténtalo de nuevo en unos segundos.",
            );
            error.retry_after = Some(BUSY_RETRY_AFTER);
            Err(error.into_response())
        }
    }
}

/// Middleware de acceso a `/mcp` (ADR 0028 §2): toda respuesta, también los
/// rechazos, sale con `Cache-Control: no-store`.
async fn guard(State(state): State<AppState>, request: Request, next: Next) -> Response {
    let mut response = admit(&state, request, next).await;
    response
        .headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

async fn admit(state: &AppState, mut request: Request, next: Next) -> Response {
    let peer = request
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .map_or(IpAddr::V4(Ipv4Addr::UNSPECIFIED), |c| c.0.ip());
    let headers = request.headers();
    let trusted = &state.config.trusted_proxies;
    let client = network::client_ip(peer, header(headers, "x-forwarded-for"), trusted);

    if let Some(origin) = headers.get(ORIGIN) {
        let host = network::public_host(
            peer,
            header(headers, "x-forwarded-host"),
            header(headers, HOST.as_str()),
            trusted,
        );
        let same = origin
            .to_str()
            .is_ok_and(|origin| network::origin_matches_host(origin, host));
        if !same {
            tracing::warn!(%client, "petición MCP rechazada: Origin de otro sitio");
            return AppError::new(
                ErrorCode::Forbidden,
                "El origen de la petición no es este servidor.",
            )
            .into_response();
        }
    }

    match auth::setup_required(state).await {
        Ok(false) => {}
        Ok(true) => {
            return AppError::new(
                ErrorCode::SetupRequired,
                "Falta crear el primer administrador.",
            )
            .into_response()
        }
        Err(error) => return error.into_response(),
    }

    let Some(secret) = bearer(headers) else {
        tracing::warn!(%client, "petición MCP sin token Bearer");
        return unauthorized();
    };
    let principal = match tokens::authenticate(state, secret).await {
        Ok(principal) => principal,
        Err(error) if error.code == ErrorCode::Unauthenticated => {
            // Nunca se registra el token (ADR 0028 §6).
            tracing::warn!(%client, "petición MCP con un token desconocido o revocado");
            return unauthorized();
        }
        Err(error) => return error.into_response(),
    };

    let declared = header(headers, CONTENT_LENGTH.as_str()).and_then(|v| v.parse::<u64>().ok());
    if declared.is_some_and(|len| len > MAX_BODY_BYTES as u64) {
        return AppError::new(
            ErrorCode::PayloadTooLarge,
            "La petición supera 16 MiB, el máximo de /mcp.",
        )
        .into_response();
    }

    // El turno dura hasta que rmcp produce la respuesta (JSON completo, sin SSE).
    let _slot = match acquire_slot(&state.mcp_slots, SLOT_WAIT).await {
        Ok(permit) => permit,
        Err(response) => {
            tracing::warn!(%client, "petición MCP rechazada: demasiadas a la vez");
            return response;
        }
    };
    request.extensions_mut().insert(principal);
    next.run(request).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_bearer_tokens_only() {
        let mut headers = HeaderMap::new();
        assert_eq!(bearer(&headers), None);
        headers.insert(AUTHORIZATION, HeaderValue::from_static("Bearer dsc_abc"));
        assert_eq!(bearer(&headers), Some("dsc_abc"));
        headers.insert(AUTHORIZATION, HeaderValue::from_static("bearer   dsc_abc "));
        assert_eq!(bearer(&headers), Some("dsc_abc"));
        headers.insert(AUTHORIZATION, HeaderValue::from_static("Basic dsc_abc"));
        assert_eq!(bearer(&headers), None);
        headers.insert(AUTHORIZATION, HeaderValue::from_static("Bearer "));
        assert_eq!(bearer(&headers), None);
    }

    #[tokio::test]
    async fn slots_limit_concurrency_and_busy_is_503() {
        let slots = Arc::new(Semaphore::new(MAX_CONCURRENT_REQUESTS));
        let wait = Duration::from_millis(50);
        let mut held = Vec::new();
        for _ in 0..MAX_CONCURRENT_REQUESTS {
            held.push(acquire_slot(&slots, wait).await.expect("turno libre"));
        }
        let busy = acquire_slot(&slots, wait).await.expect_err("sin turno");
        assert_eq!(busy.status(), axum::http::StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(
            busy.headers().get(axum::http::header::RETRY_AFTER),
            Some(&HeaderValue::from(BUSY_RETRY_AFTER))
        );
        // Al terminar una petición, la siguiente que espera entra.
        let waiting = tokio::spawn({
            let slots = slots.clone();
            async move { acquire_slot(&slots, Duration::from_secs(5)).await.is_ok() }
        });
        held.pop();
        assert!(waiting.await.expect("tarea"));
    }
}
