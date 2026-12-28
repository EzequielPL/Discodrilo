//! Administración de usuarios y permisos (RF-3) y de las carpetas que se comparten
//! (RF-13). La autorización la deciden los servicios `users` y `shares::admin`, no el
//! handler.

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};

use super::extract::{ApiJson, ApiQuery, Authenticated};
use super::shares::KindBody;
use crate::error::AppResult;
use crate::permissions::{Level, Role};
use crate::shares::admin::{self as shares_admin, FolderStatus};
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
    kind: KindBody,
    mount: String,
    path: String,
    /// Disco en el que está, si se conoce.
    disk: Option<String>,
    /// Shares que lo contienen: su acceso incluye este.
    contained_in: Vec<String>,
    available: bool,
    read_only: bool,
    last_seen_at: String,
}

impl From<shares_admin::Detail> for AdminShare {
    fn from(detail: shares_admin::Detail) -> Self {
        let share = detail.share;
        Self {
            kind: share.kind().into(),
            disk: detail.disk,
            contained_in: detail.contained_in,
            id: share.id,
            name: share.name,
            mount: share.mount,
            path: share.path.to_string(),
            available: share.available,
            read_only: share.read_only,
            last_seen_at: share.last_seen_at,
        }
    }
}

#[derive(Serialize)]
pub struct AdminShareList {
    shares: Vec<AdminShare>,
}

pub async fn list_shares(
    State(state): State<AppState>,
    auth: Authenticated,
) -> AppResult<Json<AdminShareList>> {
    let shares = shares_admin::list(&state, auth.principal())?;
    Ok(Json(AdminShareList {
        shares: shares.into_iter().map(AdminShare::from).collect(),
    }))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NewShareBody {
    mount: String,
    /// Vacía: el montaje entero.
    path: String,
}

pub async fn add_share(
    State(state): State<AppState>,
    auth: Authenticated,
    ApiJson(body): ApiJson<NewShareBody>,
) -> AppResult<(StatusCode, Json<AdminShare>)> {
    let share = shares_admin::add(&state, auth.principal(), &body.mount, &body.path).await?;
    Ok((StatusCode::CREATED, Json(share.into())))
}

pub async fn remove_share(
    State(state): State<AppState>,
    auth: Authenticated,
    Path(share_id): Path<String>,
) -> AppResult<StatusCode> {
    shares_admin::remove(&state, auth.principal(), &share_id).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Serialize)]
pub struct DiskBody {
    mount: String,
    kind: KindBody,
    /// Disco en el que está la carpeta montada, si se conoce.
    disk: Option<String>,
    read_only: bool,
    /// Se comparte entero.
    shared: bool,
    /// Carpetas suyas que se comparten.
    folders: usize,
    total_bytes: Option<u64>,
    used_bytes: Option<u64>,
    free_bytes: Option<u64>,
    low_space: bool,
}

#[derive(Serialize)]
pub struct DiskList {
    disks: Vec<DiskBody>,
}

pub async fn list_disks(
    State(state): State<AppState>,
    auth: Authenticated,
) -> AppResult<Json<DiskList>> {
    let disks = shares_admin::disks(&state, auth.principal()).await?;
    Ok(Json(DiskList {
        disks: disks
            .into_iter()
            .map(|disk| DiskBody {
                mount: disk.name,
                kind: disk.kind.into(),
                disk: disk.disk,
                read_only: disk.read_only,
                shared: disk.shared,
                folders: disk.folders,
                total_bytes: disk.space.map(|space| space.total),
                used_bytes: disk.space.map(|space| space.used),
                free_bytes: disk.space.map(|space| space.free),
                low_space: disk.space.is_some_and(|space| space.is_low()),
            })
            .collect(),
    }))
}

#[derive(Deserialize)]
pub struct FolderQuery {
    mount: String,
    #[serde(default)]
    path: String,
}

#[derive(Serialize)]
pub struct FolderBody {
    name: String,
    path: String,
    status: &'static str,
}

#[derive(Serialize)]
pub struct FolderList {
    mount: String,
    path: String,
    status: &'static str,
    truncated: bool,
    folders: Vec<FolderBody>,
}

fn status_name(status: FolderStatus) -> &'static str {
    match status {
        FolderStatus::Available => "available",
        FolderStatus::Added => "added",
        FolderStatus::Unreadable => "unreadable",
    }
}

pub async fn list_folders(
    State(state): State<AppState>,
    auth: Authenticated,
    ApiQuery(query): ApiQuery<FolderQuery>,
) -> AppResult<Json<FolderList>> {
    let listing =
        shares_admin::folders(&state, auth.principal(), &query.mount, &query.path).await?;
    Ok(Json(FolderList {
        mount: listing.mount,
        path: listing.path.to_string(),
        status: status_name(listing.status),
        truncated: listing.truncated,
        folders: listing
            .folders
            .into_iter()
            .map(|folder| FolderBody {
                name: folder.name,
                path: folder.path.to_string(),
                status: status_name(folder.status),
            })
            .collect(),
    }))
}
