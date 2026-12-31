//! SPA React embebida en el binario con rust-embed y fallback a `index.html`
//! para las rutas del cliente. Mientras falte el primer admin, las páginas
//! redirigen a la bienvenida (ADR 0010).

use std::borrow::Cow;

use axum::extract::State;
use axum::http::header::{
    ACCEPT_ENCODING, CACHE_CONTROL, CONTENT_ENCODING, CONTENT_SECURITY_POLICY, CONTENT_TYPE,
    LOCATION, VARY,
};
use axum::http::{HeaderMap, HeaderName, HeaderValue, Method, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use axum::Router;

use crate::auth;
use crate::error::AppError;
use crate::AppState;

/// Ruta de la pantalla de bienvenida en la SPA.
pub const WELCOME_ROUTE: &str = "/bienvenida";

/// Rutas del explorador en la SPA: lo que sigue son nombres de carpetas del usuario.
const EXPLORER_PREFIX: &str = "s/";

/// CSP de la SPA (index.html y recursos; ADR 0027 §12). Solo código propio: sin
/// scripts en línea ni `eval`; pdf.js y su worker son chunks del mismo origen.
/// `'unsafe-inline'` en estilos cubre los atributos `style` de React; `data:` y
/// `blob:` en imágenes, las que generan el navegador y pdf.js. No se aplica a
/// `/api` (JSON y el visor, con su propia CSP) ni a `/mcp`.
pub const CONTENT_SECURITY_POLICY_VALUE: &str = "default-src 'self'; script-src 'self'; \
    worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; \
    font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; \
    frame-ancestors 'none'; form-action 'self'";

/// Rutas que nunca son de la SPA: responden 404 con el error JSON común en vez de
/// `index.html`. Además de `/api` y `/mcp`, las de descubrimiento y registro OAuth
/// que prueban los clientes MCP (`/.well-known/oauth-protected-resource`,
/// `/.well-known/oauth-authorization-server`, `/register`…): Discodrilo no usa
/// OAuth (ADR 0028 §10) y un 200 con HTML confunde a esos clientes.
const RESERVED_PREFIXES: [&str; 6] = [
    "/api",
    "/mcp",
    "/.well-known",
    "/register",
    "/authorize",
    "/token",
];

#[derive(rust_embed::Embed)]
#[folder = "../frontend/dist/"]
struct Assets;

pub fn router() -> Router<AppState> {
    Router::new().fallback(serve)
}

async fn serve(
    State(state): State<AppState>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    let path = uri.path();
    let reserved = |prefix: &str| path == prefix || path.starts_with(&format!("{prefix}/"));
    if RESERVED_PREFIXES.iter().any(|prefix| reserved(prefix)) {
        return AppError::not_found().into_response();
    }
    if method != Method::GET && method != Method::HEAD {
        return StatusCode::METHOD_NOT_ALLOWED.into_response();
    }
    let relative = path.trim_start_matches('/');
    if relative.split('/').any(|s| s == ".." || s.contains('\\')) {
        return StatusCode::NOT_FOUND.into_response();
    }
    if !relative.is_empty() {
        if let Some(response) = asset(relative, &headers) {
            return response;
        }
        // Un recurso inexistente no es una ruta de la SPA. Las del explorador
        // (`/s/<share>/<carpeta>`) sí, aunque la carpeta lleve un punto («v1.0»).
        if !relative.starts_with(EXPLORER_PREFIX)
            && relative
                .rsplit('/')
                .next()
                .is_some_and(|last| last.contains('.'))
        {
            return StatusCode::NOT_FOUND.into_response();
        }
    }
    let setup_required = match auth::setup_required(&state).await {
        Ok(required) => required,
        Err(error) => return error.into_response(),
    };
    let on_welcome = path == WELCOME_ROUTE;
    if setup_required && !on_welcome {
        return redirect(WELCOME_ROUTE);
    }
    if !setup_required && on_welcome {
        return redirect("/");
    }
    asset("index.html", &headers).unwrap_or_else(|| {
        (
            StatusCode::NOT_FOUND,
            "Frontend no incluido en este binario.",
        )
            .into_response()
    })
}

/// Recurso embebido, si existe. La compilación del frontend deja junto a cada texto su
/// versión `.gz` (ADR 0027 §160): se sirve a quien la acepta, sin comprimir nada aquí.
fn asset(path: &str, headers: &HeaderMap) -> Option<Response> {
    let file = Assets::get(path)?;
    let immutable = path.starts_with("assets/");
    let Some(compressed) = Assets::get(&format!("{path}.gz")) else {
        return Some(file_response(path, file.data, immutable));
    };
    let gzip = accepts_gzip(headers);
    let data = if gzip { compressed.data } else { file.data };
    let mut response = file_response(path, data, immutable);
    let headers = response.headers_mut();
    headers.insert(VARY, HeaderValue::from_static("Accept-Encoding"));
    if gzip {
        headers.insert(CONTENT_ENCODING, HeaderValue::from_static("gzip"));
    }
    Some(response)
}

/// Si `Accept-Encoding` admite gzip (`gzip` o `*`, salvo con `q=0`).
fn accepts_gzip(headers: &HeaderMap) -> bool {
    let quality = |wanted: &str| {
        headers
            .get_all(ACCEPT_ENCODING)
            .iter()
            .filter_map(|value| value.to_str().ok())
            .flat_map(|value| value.split(','))
            .find_map(|item| {
                let mut parts = item.split(';').map(str::trim);
                parts.next()?.eq_ignore_ascii_case(wanted).then_some(())?;
                let q = parts.find_map(|part| part.strip_prefix("q="));
                Some(q.map_or(1.0, |q| q.parse::<f32>().unwrap_or(0.0)))
            })
    };
    quality("gzip")
        .or_else(|| quality("*"))
        .is_some_and(|q| q > 0.0)
}

fn redirect(to: &'static str) -> Response {
    (
        StatusCode::SEE_OTHER,
        [(LOCATION, HeaderValue::from_static(to))],
    )
        .into_response()
}

/// Tipo MIME de un recurso de la SPA por su extensión (`.woff2` → `font/woff2`,
/// `.mjs` del worker de pdf.js → JavaScript…); desconocido → `application/octet-stream`.
pub fn content_type(path: &str) -> HeaderValue {
    let mime = mime_guess::from_path(path).first_or_octet_stream();
    HeaderValue::from_str(mime.as_ref())
        .unwrap_or(HeaderValue::from_static("application/octet-stream"))
}

fn file_response(path: &str, data: Cow<'static, [u8]>, immutable: bool) -> Response {
    let content_type = content_type(path);
    let cache = if immutable {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache"
    };
    (
        [
            (CONTENT_TYPE, content_type),
            (CACHE_CONTROL, HeaderValue::from_static(cache)),
            (
                CONTENT_SECURITY_POLICY,
                HeaderValue::from_static(CONTENT_SECURITY_POLICY_VALUE),
            ),
            (
                HeaderName::from_static("x-content-type-options"),
                HeaderValue::from_static("nosniff"),
            ),
            (
                HeaderName::from_static("x-frame-options"),
                HeaderValue::from_static("DENY"),
            ),
            (
                HeaderName::from_static("referrer-policy"),
                HeaderValue::from_static("same-origin"),
            ),
        ],
        data,
    )
        .into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gzip_is_negotiated() {
        let accepts = |values: &[&'static str]| {
            let mut headers = HeaderMap::new();
            for value in values {
                headers.append(ACCEPT_ENCODING, HeaderValue::from_static(value));
            }
            accepts_gzip(&headers)
        };
        assert!(accepts(&["gzip, deflate, br, zstd"]));
        assert!(accepts(&["br;q=1.0, GZIP;q=0.5"]));
        assert!(accepts(&["br", "gzip"]));
        assert!(accepts(&["*"]));
        assert!(!accepts(&[]));
        assert!(!accepts(&["identity"]));
        assert!(!accepts(&["br, x-gzip2"]));
        assert!(!accepts(&["gzip;q=0, *"]));
        assert!(!accepts(&["*;q=0"]));
    }
}
