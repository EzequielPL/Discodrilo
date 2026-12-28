//! Gestión de archivos y papelera (RF-7, RF-8, ADR 0025). Los handlers solo
//! traducen HTTP; la autorización y la lógica están en `shares::manage` y `trash`.

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};

use super::extract::{ApiJson, ApiQuery, Authenticated};
use super::files::EntryBody;
use crate::error::{AppError, AppResult, ErrorCode};
use crate::filesystem::MoveConflict;
use crate::shares::manage::{self, ItemOutcome};
use crate::trash::{self, TrashEntry};
use crate::AppState;

/// Error de un elemento de una operación múltiple (mismos códigos que el error común).
#[derive(Serialize)]
pub struct ItemError {
    code: ErrorCode,
    message: String,
}

impl From<AppError> for ItemError {
    fn from(error: AppError) -> Self {
        Self {
            code: error.code,
            message: error.message.into_owned(),
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CreateFolderRequest {
    #[serde(default)]
    path: String,
    name: String,
}

pub async fn create_folder(
    State(state): State<AppState>,
    auth: Authenticated,
    Path(share_id): Path<String>,
    ApiJson(request): ApiJson<CreateFolderRequest>,
) -> AppResult<(StatusCode, Json<EntryBody>)> {
    let entry = manage::create_folder(
        &state,
        auth.principal(),
        &share_id,
        &request.path,
        &request.name,
    )
    .await?;
    Ok((StatusCode::CREATED, Json(entry.into())))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RenameRequest {
    path: String,
    new_name: String,
}

pub async fn rename(
    State(state): State<AppState>,
    auth: Authenticated,
    Path(share_id): Path<String>,
    ApiJson(request): ApiJson<RenameRequest>,
) -> AppResult<Json<EntryBody>> {
    let entry = manage::rename(
        &state,
        auth.principal(),
        &share_id,
        &request.path,
        &request.new_name,
    )
    .await?;
    Ok(Json(entry.into()))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MoveRequest {
    paths: Vec<String>,
    destination: String,
    #[serde(default)]
    on_conflict: MoveConflict,
}

#[derive(Serialize)]
pub struct MoveResult {
    path: String,
    ok: bool,
    new_path: Option<String>,
    error: Option<ItemError>,
}

#[derive(Serialize)]
pub struct Results<T> {
    results: Vec<T>,
}

pub async fn move_items(
    State(state): State<AppState>,
    auth: Authenticated,
    Path(share_id): Path<String>,
    ApiJson(request): ApiJson<MoveRequest>,
) -> AppResult<Json<Results<MoveResult>>> {
    let outcomes = manage::move_items(
        &state,
        auth.principal(),
        &share_id,
        &request.paths,
        &request.destination,
        request.on_conflict,
    )
    .await?;
    let results = outcomes
        .into_iter()
        .map(|ItemOutcome { path, result }| match result {
            Ok(new_path) => MoveResult {
                path,
                ok: true,
                new_path: Some(new_path),
                error: None,
            },
            Err(error) => MoveResult {
                path,
                ok: false,
                new_path: None,
                error: Some(error.into()),
            },
        })
        .collect();
    Ok(Json(Results { results }))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PathsRequest {
    paths: Vec<String>,
}

#[derive(Serialize)]
pub struct DeleteResult {
    path: String,
    ok: bool,
    entry_id: Option<String>,
    error: Option<ItemError>,
}

fn delete_results<T>(
    outcomes: Vec<ItemOutcome<T>>,
    entry_id: impl Fn(T) -> Option<String>,
) -> Results<DeleteResult> {
    let results = outcomes
        .into_iter()
        .map(|ItemOutcome { path, result }| match result {
            Ok(value) => DeleteResult {
                path,
                ok: true,
                entry_id: entry_id(value),
                error: None,
            },
            Err(error) => DeleteResult {
                path,
                ok: false,
                entry_id: None,
                error: Some(error.into()),
            },
        })
        .collect();
    Results { results }
}

pub async fn move_to_trash(
    State(state): State<AppState>,
    auth: Authenticated,
    Path(share_id): Path<String>,
    ApiJson(request): ApiJson<PathsRequest>,
) -> AppResult<Json<Results<DeleteResult>>> {
    let outcomes = trash::delete(&state, auth.principal(), &share_id, &request.paths).await?;
    Ok(Json(delete_results(outcomes, Some)))
}

pub async fn purge_paths(
    State(state): State<AppState>,
    auth: Authenticated,
    Path(share_id): Path<String>,
    ApiJson(request): ApiJson<PathsRequest>,
) -> AppResult<Json<Results<DeleteResult>>> {
    let outcomes =
        manage::delete_permanently(&state, auth.principal(), &share_id, &request.paths).await?;
    Ok(Json(delete_results(outcomes, |()| None)))
}

#[derive(Deserialize)]
pub struct TrashQuery {
    limit: Option<String>,
    cursor: Option<String>,
}

#[derive(Serialize)]
pub struct TrashEntryBody {
    id: String,
    share_id: String,
    name: String,
    original_path: String,
    kind: &'static str,
    deleted_by: String,
    deleted_at: String,
    purge_after: String,
    days_left: i64,
}

impl From<TrashEntry> for TrashEntryBody {
    fn from(entry: TrashEntry) -> Self {
        Self {
            id: entry.id,
            share_id: entry.share_id,
            name: entry.name,
            original_path: entry.original_path,
            kind: entry.kind.as_str(),
            deleted_by: entry.deleted_by,
            deleted_at: entry.deleted_at,
            purge_after: entry.purge_after,
            days_left: entry.days_left,
        }
    }
}

#[derive(Serialize)]
pub struct TrashListBody {
    entries: Vec<TrashEntryBody>,
    next_cursor: Option<String>,
}

pub async fn list_trash(
    State(state): State<AppState>,
    auth: Authenticated,
    Path(share_id): Path<String>,
    ApiQuery(query): ApiQuery<TrashQuery>,
) -> AppResult<Json<TrashListBody>> {
    let (limit, cursor) = trash::parse_page(query.limit.as_deref(), query.cursor.as_deref())?;
    let page = trash::list(&state, auth.principal(), &share_id, limit, cursor).await?;
    Ok(Json(TrashListBody {
        entries: page.entries.into_iter().map(TrashEntryBody::from).collect(),
        next_cursor: page.next_cursor,
    }))
}

#[derive(Serialize)]
pub struct TrashCountBody {
    share_id: String,
    count: i64,
}

#[derive(Serialize)]
pub struct AllTrashBody {
    entries: Vec<TrashEntryBody>,
    next_cursor: Option<String>,
    counts: Vec<TrashCountBody>,
}

pub async fn list_all_trash(
    State(state): State<AppState>,
    auth: Authenticated,
    ApiQuery(query): ApiQuery<TrashQuery>,
) -> AppResult<Json<AllTrashBody>> {
    let (limit, cursor) = trash::parse_page(query.limit.as_deref(), query.cursor.as_deref())?;
    let (page, counts) = trash::list_all(&state, auth.principal(), limit, cursor).await?;
    Ok(Json(AllTrashBody {
        entries: page.entries.into_iter().map(TrashEntryBody::from).collect(),
        next_cursor: page.next_cursor,
        counts: counts
            .into_iter()
            .map(|c| TrashCountBody {
                share_id: c.share_id,
                count: c.count,
            })
            .collect(),
    }))
}

#[derive(Serialize)]
pub struct RestoreBody {
    path: String,
    renamed: bool,
}

pub async fn restore(
    State(state): State<AppState>,
    auth: Authenticated,
    Path((share_id, entry_id)): Path<(String, String)>,
) -> AppResult<Json<RestoreBody>> {
    let restored = trash::restore(&state, auth.principal(), &share_id, &entry_id).await?;
    Ok(Json(RestoreBody {
        path: restored.path.to_string(),
        renamed: restored.renamed,
    }))
}

pub async fn purge_entry(
    State(state): State<AppState>,
    auth: Authenticated,
    Path((share_id, entry_id)): Path<(String, String)>,
) -> AppResult<StatusCode> {
    trash::purge(&state, auth.principal(), &share_id, &entry_id).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Serialize)]
pub struct EmptyBody {
    purged: u64,
    failed: u64,
}

pub async fn empty_trash(
    State(state): State<AppState>,
    auth: Authenticated,
    Path(share_id): Path<String>,
) -> AppResult<Json<EmptyBody>> {
    let outcome = trash::empty(&state, auth.principal(), &share_id).await?;
    Ok(Json(EmptyBody {
        purged: outcome.purged,
        failed: outcome.failed,
    }))
}

pub async fn empty_all_trash(
    State(state): State<AppState>,
    auth: Authenticated,
) -> AppResult<Json<EmptyBody>> {
    let outcome = trash::empty_all(&state, auth.principal()).await?;
    Ok(Json(EmptyBody {
        purged: outcome.purged,
        failed: outcome.failed,
    }))
}
