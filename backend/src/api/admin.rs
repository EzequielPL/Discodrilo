//! Administración de usuarios, permisos y shares (RF-3). La autorización la decide
//! el servicio `users`, no el handler.

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};

use super::extract::{ApiJson, Authenticated};
use crate::error::AppResult;
use crate::permissions::{Level, Role};
use crate::shares;
use crate::users::{self, NewUserInput, UserDetail};
use crate::AppState;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PermissionBody {
    share_id: String,
    level: Level,
}

fn to_entries(permissions: Vec<PermissionBody>) -> Vec<(String, Level)> {
    permissions
        .into_iter()
        .map(|p| (p.share_id, p.level))
        .collect()
}

#[derive(Serialize)]
pub struct PermissionSummary {
    view: usize,
    edit: usize,
}

#[derive(Serialize)]
pub struct UserSummaryBody {
    id: String,
    username: String,
    role: Role,
    created_at: String,
    permissions: PermissionSummary,
}

#[derive(Serialize)]
pub struct UserList {
    users: Vec<UserSummaryBody>,
}

#[derive(Serialize)]
pub struct UserBody {
    id: String,
    username: String,
    role: Role,
    created_at: String,
    updated_at: String,
    permissions: Vec<PermissionBody>,
}

impl From<UserDetail> for UserBody {
    fn from(user: UserDetail) -> Self {
        Self {
            id: user.id,
            username: user.username,
            role: user.role,
            created_at: user.created_at,
            updated_at: user.updated_at,
            permissions: user
                .permissions
                .into_iter()
                .map(|(share_id, level)| PermissionBody { share_id, level })
                .collect(),
        }
    }
}

pub async fn list_users(
    State(state): State<AppState>,
    auth: Authenticated,
) -> AppResult<Json<UserList>> {
    let users = users::list(&state, auth.principal()).await?;
    Ok(Json(UserList {
        users: users
            .into_iter()
            .map(|u| UserSummaryBody {
                id: u.id,
                username: u.username,
                role: u.role,
                created_at: u.created_at,
                permissions: PermissionSummary {
                    view: u.view_count,
                    edit: u.edit_count,
                },
            })
            .collect(),
    }))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NewUserBody {
    username: String,
    password: String,
    role: Role,
    #[serde(default)]
    permissions: Vec<PermissionBody>,
}

pub async fn create_user(
    State(state): State<AppState>,
    auth: Authenticated,
    ApiJson(body): ApiJson<NewUserBody>,
) -> AppResult<(StatusCode, Json<UserBody>)> {
    let permissions = to_entries(body.permissions);
    let user = users::create(
        &state,
        auth.principal(),
        NewUserInput {
            username: &body.username,
            password: &body.password,
            role: body.role,
            permissions: &permissions,
        },
    )
    .await?;
    Ok((StatusCode::CREATED, Json(user.into())))
}

pub async fn get_user(
    State(state): State<AppState>,
    auth: Authenticated,
    Path(user_id): Path<String>,
) -> AppResult<Json<UserBody>> {
    Ok(Json(
        users::get(&state, auth.principal(), &user_id).await?.into(),
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UserPatch {
    username: Option<String>,
    role: Option<Role>,
}

pub async fn update_user(
    State(state): State<AppState>,
    auth: Authenticated,
    Path(user_id): Path<String>,
    ApiJson(body): ApiJson<UserPatch>,
) -> AppResult<Json<UserBody>> {
    let user = users::update(
        &state,
        auth.principal(),
        &user_id,
        body.username.as_deref(),
        body.role,
    )
    .await?;
    Ok(Json(user.into()))
}

pub async fn delete_user(
    State(state): State<AppState>,
    auth: Authenticated,
    Path(user_id): Path<String>,
) -> AppResult<StatusCode> {
    users::delete(&state, auth.principal(), &user_id).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PasswordReset {
    password: String,
}

pub async fn reset_password(
    State(state): State<AppState>,
    auth: Authenticated,
    Path(user_id): Path<String>,
    ApiJson(body): ApiJson<PasswordReset>,
) -> AppResult<StatusCode> {
    users::reset_password(&state, auth.principal(), &user_id, &body.password).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PermissionMatrix {
    permissions: Vec<PermissionBody>,
}

pub async fn replace_permissions(
    State(state): State<AppState>,
    auth: Authenticated,
    Path(user_id): Path<String>,
    ApiJson(body): ApiJson<PermissionMatrix>,
) -> AppResult<StatusCode> {
    let entries = to_entries(body.permissions);
    users::replace_permissions(&state, auth.principal(), &user_id, &entries).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Serialize)]
pub struct AdminShare {
    id: String,
    name: String,
    available: bool,
    read_only: bool,
    last_seen_at: String,
}

#[derive(Serialize)]
pub struct AdminShareList {
    shares: Vec<AdminShare>,
}

pub async fn list_shares(
    State(state): State<AppState>,
    auth: Authenticated,
) -> AppResult<Json<AdminShareList>> {
    let shares = shares::list_all(&state, auth.principal())?;
    Ok(Json(AdminShareList {
        shares: shares
            .into_iter()
            .map(|s| AdminShare {
                id: s.id,
                name: s.name,
                available: s.available,
                read_only: s.read_only,
                last_seen_at: s.last_seen_at,
            })
            .collect(),
    }))
}
