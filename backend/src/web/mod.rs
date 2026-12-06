//! SPA React embebida en el binario con rust-embed y fallback a `index.html`
//! para las rutas del cliente. Mientras falte el primer admin, las páginas
//! redirigen a la bienvenida (ADR 0010).

use std::borrow::Cow;

use axum::extract::State;
use axum::http::header::{CACHE_CONTROL, CONTENT_TYPE, LOCATION};
use axum::http::{HeaderName, HeaderValue, Method, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use axum::Router;

use crate::auth;
use crate::error::AppError;
use crate::AppState;

/// Ruta de la pantalla de bienvenida en la SPA.
pub const WELCOME_ROUTE: &str = "/bienvenida";

#[derive(rust_embed::Embed)]
#[folder = "../frontend/dist/"]
struct Assets;

pub fn router() -> Router<AppState> {
    Router::new().fallback(serve)
}

async fn serve(State(state): State<AppState>, method: Method, uri: Uri) -> Response {
    let path = uri.path();
    let reserved = |prefix: &str| path == prefix || path.starts_with(&format!("{prefix}/"));
    if reserved("/api") || reserved("/mcp") {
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
        if let Some(file) = Assets::get(relative) {
            let immutable = relative.starts_with("assets/");
            return file_response(relative, file.data, immutable);
        }
        // Un recurso inexistente no es una ruta de la SPA.
        if relative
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
    match Assets::get("index.html") {
        Some(index) => file_response("index.html", index.data, false),
        None => (
            StatusCode::NOT_FOUND,
            "Frontend no incluido en este binario.",
        )
            .into_response(),
    }
}

fn redirect(to: &'static str) -> Response {
    (
        StatusCode::SEE_OTHER,
        [(LOCATION, HeaderValue::from_static(to))],
    )
        .into_response()
}

fn file_response(path: &str, data: Cow<'static, [u8]>, immutable: bool) -> Response {
    let mime = mime_guess::from_path(path).first_or_octet_stream();
    let content_type = HeaderValue::from_str(mime.as_ref())
        .unwrap_or(HeaderValue::from_static("application/octet-stream"));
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
