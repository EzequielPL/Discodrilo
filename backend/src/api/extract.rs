//! Extractores y middleware comunes: cliente (IP y HTTPS), sesión por cookie,
//! CSRF (ADR 0018) y cuerpos JSON con errores de dominio.

use std::net::{IpAddr, Ipv4Addr, SocketAddr};

use axum::extract::rejection::JsonRejection;
use axum::extract::{ConnectInfo, FromRequest, FromRequestParts, Query, Request, State};
use axum::http::header::{COOKIE, HOST, ORIGIN, SET_COOKIE};
use axum::http::request::Parts;
use axum::http::{HeaderMap, HeaderValue};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::de::DeserializeOwned;
use time::OffsetDateTime;

use crate::auth::{self, network, secrets, Principal, Session};
use crate::error::{AppError, ErrorCode};
use crate::AppState;

pub const SESSION_COOKIE: &str = "discodrilo_session";
pub const CSRF_HEADER: &str = "x-csrf-token";

/// Origen de la petición.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Client {
    pub ip: IpAddr,
    pub https: bool,
}

impl Client {
    fn from_parts(headers: &HeaderMap, peer: Option<SocketAddr>, state: &AppState) -> Self {
        // Sin `ConnectInfo` (no ocurre con `main`) se usa una IP fija.
        let peer = peer.map_or(IpAddr::V4(Ipv4Addr::UNSPECIFIED), |p| p.ip());
        let header = |name: &str| headers.get(name).and_then(|v| v.to_str().ok());
        let trusted = &state.config.trusted_proxies;
        Self {
            ip: network::client_ip(peer, header("x-forwarded-for"), trusted),
            https: network::is_https(peer, header("x-forwarded-proto"), trusted),
        }
    }
}

impl FromRequestParts<AppState> for Client {
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, AppError> {
        let peer = parts
            .extensions
            .get::<ConnectInfo<SocketAddr>>()
            .map(|c| c.0);
        Ok(Self::from_parts(&parts.headers, peer, state))
    }
}

/// Sesión resuelta por [`session_layer`], guardada en las extensiones.
#[derive(Debug, Clone)]
pub struct CurrentSession(pub Session);

/// Lee la cookie, resuelve la sesión y, si se ha renovado, reenvía la cookie con el
/// nuevo vencimiento (ADR 0023).
pub async fn session_layer(
    State(state): State<AppState>,
    mut request: Request,
    next: Next,
) -> Response {
    let Some(token) = cookie(request.headers(), SESSION_COOKIE).map(str::to_owned) else {
        return next.run(request).await;
    };
    let (session, renewed) = match auth::resolve_session(&state, &token).await {
        Ok(Some(found)) => found,
        Ok(None) => return next.run(request).await,
        Err(error) => return error.into_response(),
    };
    let peer = request
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .map(|c| c.0);
    let client = Client::from_parts(request.headers(), peer, &state);
    let expires_at = session.expires_at;
    request.extensions_mut().insert(CurrentSession(session));
    let mut response = next.run(request).await;
    // Un handler que ya fija la cookie (logout) tiene prioridad.
    if renewed && !response.headers().contains_key(SET_COOKIE) {
        let cookie = session_cookie(&token, expires_at, state.clock.now(), client.https);
        response.headers_mut().append(SET_COOKIE, cookie);
    }
    response
}

/// Valor de una cookie de la cabecera `Cookie`.
fn cookie<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers
        .get_all(COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .filter_map(|pair| pair.trim().split_once('='))
        .find(|(key, _)| *key == name)
        .map(|(_, value)| value)
        .filter(|value| !value.is_empty())
}

/// `Set-Cookie` de sesión: `HttpOnly`, `SameSite=Lax` y `Secure` solo bajo HTTPS.
pub fn session_cookie(
    token: &str,
    expires_at: OffsetDateTime,
    now: OffsetDateTime,
    secure: bool,
) -> HeaderValue {
    let max_age = (expires_at - now).whole_seconds().max(0);
    let secure = if secure { "; Secure" } else { "" };
    HeaderValue::from_str(&format!(
        "{SESSION_COOKIE}={token}; Path=/; Max-Age={max_age}; HttpOnly; SameSite=Lax{secure}"
    ))
    .unwrap_or_else(|_| HeaderValue::from_static("discodrilo_session=; Path=/; Max-Age=0"))
}

/// `Set-Cookie` que borra la sesión del navegador.
pub fn clear_session_cookie(secure: bool) -> HeaderValue {
    if secure {
        HeaderValue::from_static(
            "discodrilo_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure",
        )
    } else {
        HeaderValue::from_static("discodrilo_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax")
    }
}

fn csrf_rejected() -> AppError {
    AppError::new(ErrorCode::Forbidden, "Falta el token CSRF o no es válido.")
}

/// Usuario con sesión web. En métodos que modifican exige `X-CSRF-Token` igual al
/// de la sesión, comparado en tiempo constante (ADR 0018).
#[derive(Debug, Clone)]
pub struct Authenticated {
    pub session: Session,
}

impl Authenticated {
    pub fn principal(&self) -> &Principal {
        &self.session.principal
    }
}

impl<S: Send + Sync> FromRequestParts<S> for Authenticated {
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, _state: &S) -> Result<Self, AppError> {
        let CurrentSession(session) = parts
            .extensions
            .get::<CurrentSession>()
            .cloned()
            .ok_or_else(AppError::unauthenticated)?;
        if !parts.method.is_safe() {
            let sent = parts
                .headers
                .get(CSRF_HEADER)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("");
            if !secrets::constant_time_eq(sent, &session.csrf_token) {
                return Err(csrf_rejected());
            }
        }
        Ok(Self { session })
    }
}

/// CSRF de setup y login, que aún no tienen sesión (ADR 0018): cabecera no vacía y,
/// si el navegador los envía, `Sec-Fetch-Site` y `Origin` del propio host. Detrás
/// de un proxy de confianza, el host público es el de `X-Forwarded-Host`.
#[derive(Debug, Clone, Copy)]
pub struct PreSessionCsrf;

impl FromRequestParts<AppState> for PreSessionCsrf {
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, AppError> {
        let peer = parts
            .extensions
            .get::<ConnectInfo<SocketAddr>>()
            .map_or(IpAddr::V4(Ipv4Addr::UNSPECIFIED), |c| c.0.ip());
        let headers = &parts.headers;
        let header = |name| {
            headers
                .get(name)
                .and_then(|v: &HeaderValue| v.to_str().ok())
        };
        if header(CSRF_HEADER).is_none_or(|v| v.trim().is_empty()) {
            return Err(csrf_rejected());
        }
        if let Some(site) = header("sec-fetch-site") {
            if !matches!(site, "same-origin" | "none") {
                return Err(csrf_rejected());
            }
        }
        if let Some(origin) = header(ORIGIN.as_str()) {
            let origin_host = origin
                .split_once("://")
                .map(|(_, rest)| rest.trim_end_matches('/'));
            let host = network::public_host(
                peer,
                header("x-forwarded-host"),
                header(HOST.as_str()),
                &state.config.trusted_proxies,
            );
            let same =
                matches!((origin_host, host), (Some(o), Some(h)) if o.eq_ignore_ascii_case(h));
            if !same {
                return Err(csrf_rejected());
            }
        }
        Ok(Self)
    }
}

/// Parámetros de consulta cuyo rechazo es un `INVALID_INPUT` con el formato común.
pub struct ApiQuery<T>(pub T);

impl<S: Send + Sync, T: DeserializeOwned> FromRequestParts<S> for ApiQuery<T> {
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, AppError> {
        match Query::<T>::from_request_parts(parts, state).await {
            Ok(Query(value)) => Ok(Self(value)),
            Err(rejection) => {
                tracing::debug!(detail = %rejection.body_text(), "consulta rechazada");
                Err(AppError::invalid(
                    "Los parámetros de la consulta no son válidos.",
                ))
            }
        }
    }
}

/// JSON cuyo rechazo es un `INVALID_INPUT` con el formato de error común.
pub struct ApiJson<T>(pub T);

impl<S: Send + Sync, T: DeserializeOwned> FromRequest<S> for ApiJson<T> {
    type Rejection = AppError;

    async fn from_request(request: Request, state: &S) -> Result<Self, AppError> {
        match Json::<T>::from_request(request, state).await {
            Ok(Json(value)) => Ok(Self(value)),
            Err(rejection) => {
                tracing::debug!(detail = %rejection.body_text(), "cuerpo JSON rechazado");
                Err(AppError::invalid(match rejection {
                    JsonRejection::MissingJsonContentType(_) => {
                        "La petición debe enviarse como JSON (Content-Type: application/json)."
                    }
                    JsonRejection::JsonSyntaxError(_) => {
                        "El cuerpo de la petición no es JSON válido."
                    }
                    JsonRejection::JsonDataError(_) => {
                        "Faltan campos, sobran campos o algún valor no tiene el tipo esperado."
                    }
                    _ => "No se pudo leer el cuerpo de la petición.",
                }))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_session_cookie_among_others() {
        let mut headers = HeaderMap::new();
        headers.insert(
            COOKIE,
            HeaderValue::from_static("tema=oscuro; discodrilo_session=abc; otra=1"),
        );
        assert_eq!(cookie(&headers, SESSION_COOKIE), Some("abc"));
        assert_eq!(cookie(&headers, "nada"), None);
    }

    #[test]
    fn cookie_flags() {
        let now = OffsetDateTime::UNIX_EPOCH;
        let plain = session_cookie("t", now + time::Duration::days(30), now, false);
        assert_eq!(
            plain,
            "discodrilo_session=t; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax"
        );
        let secure = session_cookie("t", now, now, true);
        assert!(secure.to_str().expect("ascii").ends_with("; Secure"));
    }
}
