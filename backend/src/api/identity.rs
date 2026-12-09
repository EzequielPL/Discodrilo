//! Primer arranque (RF-1), login y logout (RF-2).

use axum::extract::State;
use axum::http::{HeaderName, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use serde::{Deserialize, Serialize};

use super::extract::{
    clear_session_cookie, session_cookie, ApiJson, Authenticated, Client, CurrentSession,
    PreSessionCsrf,
};
use super::me::MeBody;
use super::with_cookie;
use crate::auth::{self, NewSession};
use crate::error::AppResult;
use crate::AppState;

#[derive(Serialize)]
pub struct SetupStatus {
    setup_required: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Credentials {
    username: String,
    password: String,
}

pub async fn setup_status(State(state): State<AppState>) -> AppResult<Json<SetupStatus>> {
    Ok(Json(SetupStatus {
        setup_required: auth::setup_required(&state).await?,
    }))
}

pub async fn setup(
    State(state): State<AppState>,
    _csrf: PreSessionCsrf,
    client: Client,
    ApiJson(body): ApiJson<Credentials>,
) -> AppResult<Response> {
    let created = auth::setup(&state, &body.username, &body.password).await?;
    Ok(session_response(
        &state,
        StatusCode::CREATED,
        &created,
        client,
    ))
}

pub async fn login(
    State(state): State<AppState>,
    _csrf: PreSessionCsrf,
    client: Client,
    previous: Option<Extension<CurrentSession>>,
    ApiJson(body): ApiJson<Credentials>,
) -> AppResult<Response> {
    let created = auth::login(&state, &body.username, &body.password, client.ip).await?;
    // La cookie se sustituye: la sesión anterior de este navegador deja de servir.
    if let Some(Extension(CurrentSession(previous))) = previous {
        auth::logout(&state, &previous).await?;
    }
    Ok(session_response(&state, StatusCode::OK, &created, client))
}

pub async fn logout(
    State(state): State<AppState>,
    auth: Authenticated,
    client: Client,
) -> AppResult<Response> {
    auth::logout(&state, &auth.session).await?;
    // Sin previsualizaciones en la caché del navegador tras salir (ADR 0027 §12).
    // Solo "cache": la cookie ya se borra arriba y el almacenamiento local guarda
    // preferencias, no datos.
    let response = (
        StatusCode::NO_CONTENT,
        [(
            HeaderName::from_static("clear-site-data"),
            HeaderValue::from_static("\"cache\""),
        )],
    )
        .into_response();
    Ok(with_cookie(response, clear_session_cookie(client.https)))
}

fn session_response(
    state: &AppState,
    status: StatusCode,
    created: &NewSession,
    client: Client,
) -> Response {
    let cookie = session_cookie(
        &created.token,
        created.session.expires_at,
        state.clock.now(),
        client.https,
    );
    with_cookie(
        (status, Json(MeBody::from(&created.session))).into_response(),
        cookie,
    )
}
