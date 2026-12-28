//! Adaptador REST bajo `/api/v1`. Los handlers solo traducen HTTP ↔ servicios de
//! dominio. Contrato: docs/api/openapi.yaml.

mod admin;
mod extract;
pub(crate) mod files;
mod identity;
pub(crate) mod manage;
mod me;
pub(crate) mod shares;
mod updates;
mod uploads;

use axum::extract::{DefaultBodyLimit, Request, State};
use axum::http::header::{CACHE_CONTROL, RETRY_AFTER, SET_COOKIE};
use axum::http::HeaderValue;
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post, put};
use axum::{Json, Router};
use serde_json::json;
use tower_http::set_header::SetResponseHeaderLayer;

use crate::auth;
use crate::error::{AppError, ErrorCode};
use crate::AppState;

pub use extract::{Authenticated, Client, CurrentSession, SESSION_COOKIE};

pub fn router(state: AppState) -> Router<AppState> {
    // Todo salvo el primer arranque responde SETUP_REQUIRED mientras no haya
    // usuarios (ADR 0010).
    let configured = Router::new()
        .route("/auth/login", post(identity::login))
        .route("/auth/logout", post(identity::logout))
        .route("/me", get(me::get_me))
        .route("/me/password", put(me::change_password))
        .route("/me/tokens", get(me::list_tokens).post(me::create_token))
        .route("/me/tokens/{token_id}", delete(me::revoke_token))
        .route(
            "/admin/users",
            get(admin::list_users).post(admin::create_user),
        )
        .route(
            "/admin/users/{user_id}",
            get(admin::get_user)
                .patch(admin::update_user)
                .delete(admin::delete_user),
        )
        .route(
            "/admin/users/{user_id}/password",
            put(admin::reset_password),
        )
        .route(
            "/admin/users/{user_id}/permissions",
            put(admin::replace_permissions),
        )
        // Carpetas que se comparten (RF-13, ADR 0034).
        .route(
            "/admin/shares",
            get(admin::list_shares).post(admin::add_share),
        )
        .route("/admin/shares/{share_id}", delete(admin::remove_share))
        .route("/admin/disks", get(admin::list_disks))
        .route("/admin/folders", get(admin::list_folders))
        // Versiones nuevas (RF-12, ADR 0031).
        .route(
            "/admin/updates",
            get(updates::get_status).patch(updates::patch_settings),
        )
        .route("/admin/updates/check", post(updates::check))
        .route("/shares", get(shares::list_shares))
        .route("/shares/{share_id}/entries", get(files::list_entries))
        .route("/shares/{share_id}/info", get(files::entry_info))
        .route("/shares/{share_id}/search", get(files::search))
        // `get` también atiende `HEAD`.
        .route("/shares/{share_id}/download", get(files::download))
        .route("/shares/{share_id}/preview", get(files::preview))
        .route("/shares/{share_id}/archive", post(files::create_archive))
        // `HEAD` no debe consumir el id de un solo uso ni empezar el ZIP.
        .route(
            "/shares/{share_id}/archive/{archive_id}",
            get(files::download_archive).head(files::archive_head),
        )
        // Gestión y papelera (fase 3, ADR 0025).
        .route("/shares/{share_id}/folders", post(manage::create_folder))
        .route("/shares/{share_id}/rename", post(manage::rename))
        .route("/shares/{share_id}/move", post(manage::move_items))
        .route("/shares/{share_id}/purge", post(manage::purge_paths))
        .route(
            "/trash",
            get(manage::list_all_trash).delete(manage::empty_all_trash),
        )
        .route(
            "/shares/{share_id}/trash",
            get(manage::list_trash)
                .post(manage::move_to_trash)
                .delete(manage::empty_trash),
        )
        .route(
            "/shares/{share_id}/trash/{entry_id}/restore",
            post(manage::restore),
        )
        .route(
            "/shares/{share_id}/trash/{entry_id}",
            delete(manage::purge_entry),
        )
        // Subida reanudable (fase 4, ADR 0026). Las rutas tus exigen y devuelven
        // `Tus-Resumable`; el cuerpo de `PATCH` se lee en streaming, sin límite de
        // axum (nunca más allá de `Upload-Length`).
        .route(
            "/shares/{share_id}/upload-plan",
            post(uploads::plan).layer(DefaultBodyLimit::max(uploads::PLAN_BODY_LIMIT)),
        )
        .route(
            "/uploads",
            post(uploads::create)
                .options(uploads::options)
                .layer(middleware::from_fn(uploads::tus_layer)),
        )
        .route(
            "/uploads/{upload_id}",
            get(uploads::get_status)
                .head(uploads::head)
                .patch(uploads::patch)
                .delete(uploads::terminate)
                .post(uploads::method_override)
                .layer(DefaultBodyLimit::disable())
                .layer(middleware::from_fn(uploads::tus_layer)),
        )
        .route("/uploads/{upload_id}/finish", post(uploads::finish))
        .route("/me/uploads", get(uploads::list_unfinished))
        .route(
            "/me/upload-history",
            get(uploads::list_history).delete(uploads::clear_history),
        )
        .route_layer(middleware::from_fn_with_state(
            state.clone(),
            require_setup_done,
        ));

    Router::new()
        .route("/setup/status", get(identity::setup_status))
        .route("/setup", post(identity::setup))
        .merge(configured)
        .fallback(|| async { AppError::not_found() })
        .layer(middleware::from_fn_with_state(
            state,
            extract::session_layer,
        ))
        // Las respuestas de la API contienen datos de la cuenta: nunca se cachean.
        .layer(SetResponseHeaderLayer::if_not_present(
            CACHE_CONTROL,
            HeaderValue::from_static("no-store"),
        ))
}

async fn require_setup_done(
    State(state): State<AppState>,
    request: Request,
    next: Next,
) -> Response {
    match auth::setup_required(&state).await {
        Ok(false) => next.run(request).await,
        Ok(true) => AppError::new(
            ErrorCode::SetupRequired,
            "Falta crear el primer administrador.",
        )
        .into_response(),
        Err(error) => error.into_response(),
    }
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let request_id = crate::db::new_id();
        if self.code == ErrorCode::Internal {
            tracing::error!(%request_id, "respuesta de error interno");
        }
        let body = json!({
            "error": {
                "code": self.code,
                "message": self.message,
                "request_id": request_id,
            }
        });
        let mut response = (self.code.status(), Json(body)).into_response();
        if let Some(seconds) = self.retry_after {
            response
                .headers_mut()
                .insert(RETRY_AFTER, HeaderValue::from(seconds));
        }
        response
    }
}

/// Respuesta con la cookie de sesión.
fn with_cookie(mut response: Response, cookie: HeaderValue) -> Response {
    response.headers_mut().append(SET_COOKIE, cookie);
    response
}
