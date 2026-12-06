//! Mi cuenta: datos de la sesión, cambio de contraseña y tokens MCP (RF-2, RF-11).

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};

use super::extract::{ApiJson, Authenticated, Client};
use crate::auth::tokens::{self, TokenInfo};
use crate::auth::{self, Session};
use crate::db;
use crate::error::AppResult;
use crate::permissions::Role;
use crate::AppState;

#[derive(Serialize)]
pub struct MeBody {
    id: String,
    username: String,
    role: Role,
    csrf_token: String,
    session_expires_at: String,
}

impl From<&Session> for MeBody {
    fn from(session: &Session) -> Self {
        Self {
            id: session.principal.user_id.clone(),
            username: session.principal.username.clone(),
            role: session.principal.role,
            csrf_token: session.csrf_token.clone(),
            session_expires_at: db::timestamp(session.expires_at),
        }
    }
}

pub async fn get_me(auth: Authenticated) -> Json<MeBody> {
    Json(MeBody::from(&auth.session))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PasswordChange {
    current_password: String,
    new_password: String,
}

pub async fn change_password(
    State(state): State<AppState>,
    auth: Authenticated,
    client: Client,
    ApiJson(body): ApiJson<PasswordChange>,
) -> AppResult<StatusCode> {
    auth::change_password(
        &state,
        &auth.session,
        &body.current_password,
        &body.new_password,
        client.ip,
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Serialize)]
pub struct TokenBody {
    id: String,
    name: String,
    created_at: String,
    last_used_at: Option<String>,
}

impl From<TokenInfo> for TokenBody {
    fn from(info: TokenInfo) -> Self {
        Self {
            id: info.id,
            name: info.name,
            created_at: info.created_at,
            last_used_at: info.last_used_at,
        }
    }
}

#[derive(Serialize)]
pub struct TokenList {
    tokens: Vec<TokenBody>,
}

pub async fn list_tokens(
    State(state): State<AppState>,
    auth: Authenticated,
) -> AppResult<Json<TokenList>> {
    let tokens = tokens::list(&state, auth.principal()).await?;
    Ok(Json(TokenList {
        tokens: tokens.into_iter().map(TokenBody::from).collect(),
    }))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NewToken {
    name: String,
}

#[derive(Serialize)]
pub struct CreatedTokenBody {
    #[serde(flatten)]
    info: TokenBody,
    /// Secreto completo; solo aparece en esta respuesta.
    token: String,
}

pub async fn create_token(
    State(state): State<AppState>,
    auth: Authenticated,
    ApiJson(body): ApiJson<NewToken>,
) -> AppResult<(StatusCode, Json<CreatedTokenBody>)> {
    let created = tokens::create(&state, auth.principal(), &body.name).await?;
    Ok((
        StatusCode::CREATED,
        Json(CreatedTokenBody {
            info: created.info.into(),
            token: created.secret,
        }),
    ))
}

pub async fn revoke_token(
    State(state): State<AppState>,
    auth: Authenticated,
    Path(token_id): Path<String>,
) -> AppResult<StatusCode> {
    tokens::revoke(&state, auth.principal(), &token_id).await?;
    Ok(StatusCode::NO_CONTENT)
}
