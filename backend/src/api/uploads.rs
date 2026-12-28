//! Subida reanudable tus 1.0 (núcleo + creation + termination), estado en JSON,
//! decisión de conflictos y plan de subida (RF-5, ADR 0005, ADR 0026). Los handlers
//! solo traducen HTTP ↔ `uploads`; la autorización y la lógica están en el dominio.

use axum::body::Body;
use axum::extract::{Path, Request, State};
use axum::http::header::{ALLOW, CONTENT_LENGTH, CONTENT_TYPE, LOCATION};
use axum::http::{HeaderMap, HeaderName, HeaderValue, Method, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::{Deserialize, Serialize};

use super::extract::{ApiJson, ApiQuery, Authenticated};
use crate::db::{self, upload_history::HistoryRow};
use crate::error::{AppError, AppResult};
use crate::uploads::{
    self, history, NewUpload, PlanFile, Policy, Upload, TUS_EXTENSIONS, TUS_VERSION,
};
use crate::AppState;

const TUS_RESUMABLE: HeaderName = HeaderName::from_static("tus-resumable");
const TUS_VERSION_HEADER: HeaderName = HeaderName::from_static("tus-version");
const TUS_EXTENSION: HeaderName = HeaderName::from_static("tus-extension");
const UPLOAD_OFFSET: HeaderName = HeaderName::from_static("upload-offset");
const UPLOAD_LENGTH: HeaderName = HeaderName::from_static("upload-length");
const UPLOAD_METADATA: HeaderName = HeaderName::from_static("upload-metadata");
const METHOD_OVERRIDE: &str = "x-http-method-override";
const UPLOAD_DEFER_LENGTH: &str = "upload-defer-length";
const OFFSET_STREAM: &str = "application/offset+octet-stream";
/// Tamaño máximo del cuerpo de un plan (hasta 10000 rutas).
pub const PLAN_BODY_LIMIT: usize = 8 * 1024 * 1024;

fn header<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get(name).and_then(|v| v.to_str().ok())
}

/// Error común con otro estado HTTP (412 y 415 no tienen código propio).
fn with_status(error: AppError, status: StatusCode) -> Response {
    let mut response = error.into_response();
    *response.status_mut() = status;
    response
}

/// Middleware de las rutas tus: exige `Tus-Resumable: 1.0.0` (salvo `OPTIONS` y el
/// estado en JSON) y lo añade a todas las respuestas.
pub async fn tus_layer(request: Request, next: Next) -> Response {
    let exempt = matches!(*request.method(), Method::OPTIONS | Method::GET);
    let supported = header(request.headers(), TUS_RESUMABLE.as_str()) == Some(TUS_VERSION);
    let mut response = if exempt || supported {
        next.run(request).await
    } else {
        let mut response = with_status(
            AppError::invalid("Versión de tus no admitida: envía Tus-Resumable: 1.0.0."),
            StatusCode::PRECONDITION_FAILED,
        );
        response
            .headers_mut()
            .insert(TUS_VERSION_HEADER, HeaderValue::from_static(TUS_VERSION));
        response
    };
    response
        .headers_mut()
        .insert(TUS_RESUMABLE, HeaderValue::from_static(TUS_VERSION));
    response
}

/// `OPTIONS /uploads`: capacidades del servidor; sin autenticación.
pub async fn options() -> Response {
    (
        StatusCode::NO_CONTENT,
        [
            (TUS_VERSION_HEADER, HeaderValue::from_static(TUS_VERSION)),
            (TUS_EXTENSION, HeaderValue::from_static(TUS_EXTENSIONS)),
        ],
    )
        .into_response()
}

pub async fn create(
    State(state): State<AppState>,
    auth: Authenticated,
    headers: HeaderMap,
) -> AppResult<Response> {
    if headers.contains_key(UPLOAD_DEFER_LENGTH) {
        return Err(AppError::invalid(
            "Upload-Defer-Length no se admite: indica Upload-Length.",
        ));
    }
    let length = uploads::parse_size(header(&headers, UPLOAD_LENGTH.as_str()), "Upload-Length")?;
    let metadata = uploads::parse_metadata(header(&headers, UPLOAD_METADATA.as_str()))?;
    let upload = uploads::create(&state, auth.principal(), NewUpload { metadata, length }).await?;
    let location = HeaderValue::from_str(&format!("/api/v1/uploads/{}", upload.id))
        .map_err(AppError::internal)?;
    Ok((StatusCode::CREATED, [(LOCATION, location)]).into_response())
}

pub async fn head(
    State(state): State<AppState>,
    auth: Authenticated,
    Path(upload_id): Path<String>,
) -> AppResult<Response> {
    let upload = uploads::status(&state, auth.principal(), &upload_id).await?;
    let metadata =
        HeaderValue::from_str(&uploads::format_metadata(&upload)).map_err(AppError::internal)?;
    Ok((
        StatusCode::OK,
        [
            (UPLOAD_OFFSET, HeaderValue::from(upload.offset)),
            (UPLOAD_LENGTH, HeaderValue::from(upload.length)),
            (UPLOAD_METADATA, metadata),
        ],
    )
        .into_response())
}

/// `POST /uploads/{id}` con `X-HTTP-Method-Override` (tus 1.0): para clientes cuya
/// red no deja pasar `PATCH` ni `DELETE`. Sin esa cabecera, 405. Solo se admite
/// sobre `POST`, que exige CSRF igual que los métodos a los que sustituye.
pub async fn method_override(
    state: State<AppState>,
    auth: Authenticated,
    upload_id: Path<String>,
    headers: HeaderMap,
    body: Body,
) -> AppResult<Response> {
    match header(&headers, METHOD_OVERRIDE) {
        Some("PATCH") => patch(state, auth, upload_id, headers, body).await,
        Some("DELETE") => Ok(terminate(state, auth, upload_id).await?.into_response()),
        Some("HEAD") => head(state, auth, upload_id).await,
        _ => Ok((
            StatusCode::METHOD_NOT_ALLOWED,
            [(ALLOW, HeaderValue::from_static("GET,HEAD,PATCH,DELETE"))],
        )
            .into_response()),
    }
}

pub async fn patch(
    State(state): State<AppState>,
    auth: Authenticated,
    Path(upload_id): Path<String>,
    headers: HeaderMap,
    body: Body,
) -> AppResult<Response> {
    let is_offset_stream = header(&headers, CONTENT_TYPE.as_str()).is_some_and(|value| {
        value
            .split(';')
            .next()
            .is_some_and(|mime| mime.trim().eq_ignore_ascii_case(OFFSET_STREAM))
    });
    if !is_offset_stream {
        return Ok(with_status(
            AppError::invalid("El cuerpo debe enviarse como application/offset+octet-stream."),
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
        ));
    }
    let offset = uploads::parse_size(header(&headers, UPLOAD_OFFSET.as_str()), "Upload-Offset")?;
    let content_length =
        header(&headers, CONTENT_LENGTH.as_str()).and_then(|v| v.trim().parse::<u64>().ok());
    let offset = uploads::append(
        &state,
        auth.principal(),
        &upload_id,
        offset,
        content_length,
        body.into_data_stream(),
    )
    .await?;
    Ok((
        StatusCode::NO_CONTENT,
        [(UPLOAD_OFFSET, HeaderValue::from(offset))],
    )
        .into_response())
}

pub async fn terminate(
    State(state): State<AppState>,
    auth: Authenticated,
    Path(upload_id): Path<String>,
) -> AppResult<StatusCode> {
    uploads::terminate(&state, auth.principal(), &upload_id).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Estado de una subida tal como lo ve su creador.
#[derive(Serialize)]
pub struct UploadBody {
    id: String,
    share_id: String,
    path: String,
    length: u64,
    offset: u64,
    state: &'static str,
    policy: &'static str,
    final_path: Option<String>,
    conflict: Option<&'static str>,
}

impl From<Upload> for UploadBody {
    fn from(upload: Upload) -> Self {
        Self {
            id: upload.id,
            share_id: upload.share_id,
            path: upload.path,
            length: upload.length,
            offset: upload.offset,
            state: upload.state.as_str(),
            policy: upload.policy.as_str(),
            final_path: upload.final_path,
            conflict: upload.conflict.map(|c| c.as_str()),
        }
    }
}

pub async fn get_status(
    State(state): State<AppState>,
    auth: Authenticated,
    Path(upload_id): Path<String>,
) -> AppResult<Json<UploadBody>> {
    let upload = uploads::status(&state, auth.principal(), &upload_id).await?;
    Ok(Json(upload.into()))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FinishRequest {
    policy: String,
}

pub async fn finish(
    State(state): State<AppState>,
    auth: Authenticated,
    Path(upload_id): Path<String>,
    ApiJson(request): ApiJson<FinishRequest>,
) -> AppResult<Json<UploadBody>> {
    let policy = Policy::parse(&request.policy)
        .ok_or_else(|| AppError::invalid("La política debe ser fail, replace o rename."))?;
    let upload = uploads::finish(&state, auth.principal(), &upload_id, policy).await?;
    Ok(Json(upload.into()))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PlanFileRequest {
    path: String,
    size: u64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PlanRequest {
    files: Vec<PlanFileRequest>,
}

#[derive(Serialize)]
pub struct PlanFileBody {
    path: String,
    status: &'static str,
    existing: Option<ExistingBody>,
}

/// El archivo que ya ocupa el destino, para que el usuario decida comparando.
#[derive(Serialize)]
pub struct ExistingBody {
    size: u64,
    modified: Option<String>,
}

#[derive(Serialize)]
pub struct PlanBody {
    files: Vec<PlanFileBody>,
    total_size: u64,
    free_space: Option<u64>,
}

pub async fn plan(
    State(state): State<AppState>,
    auth: Authenticated,
    Path(share_id): Path<String>,
    ApiJson(request): ApiJson<PlanRequest>,
) -> AppResult<Json<PlanBody>> {
    let files = request
        .files
        .into_iter()
        .map(|f| PlanFile {
            path: f.path,
            size: f.size,
        })
        .collect();
    let plan = uploads::plan(&state, auth.principal(), &share_id, files).await?;
    Ok(Json(PlanBody {
        files: plan
            .files
            .into_iter()
            .map(|file| PlanFileBody {
                path: file.path,
                status: file.status.as_str(),
                existing: file.existing.map(|existing| ExistingBody {
                    size: existing.size,
                    modified: existing.modified.map(db::timestamp),
                }),
            })
            .collect(),
        total_size: plan.total_size,
        free_space: plan.free_space,
    }))
}

#[derive(Serialize)]
pub struct UnfinishedBody {
    #[serde(flatten)]
    upload: UploadBody,
    active: bool,
    expires_at: String,
}

#[derive(Serialize)]
pub struct UnfinishedListBody {
    uploads: Vec<UnfinishedBody>,
}

pub async fn list_unfinished(
    State(state): State<AppState>,
    auth: Authenticated,
) -> AppResult<Json<UnfinishedListBody>> {
    let uploads = uploads::unfinished(&state, auth.principal()).await?;
    Ok(Json(UnfinishedListBody {
        uploads: uploads
            .into_iter()
            .map(|item| UnfinishedBody {
                upload: item.upload.into(),
                active: item.active,
                expires_at: item.expires_at,
            })
            .collect(),
    }))
}

#[derive(Deserialize)]
pub struct HistoryQuery {
    limit: Option<String>,
    cursor: Option<String>,
}

#[derive(Serialize)]
pub struct HistoryEntryBody {
    id: String,
    share_id: String,
    path: String,
    length: u64,
    result: &'static str,
    finished_at: String,
}

impl From<HistoryRow> for HistoryEntryBody {
    fn from(row: HistoryRow) -> Self {
        Self {
            id: row.id,
            share_id: row.share_id,
            path: row.path,
            length: row.length,
            result: row.result.as_str(),
            finished_at: row.finished_at,
        }
    }
}

#[derive(Serialize)]
pub struct HistoryBody {
    entries: Vec<HistoryEntryBody>,
    next_cursor: Option<String>,
}

pub async fn list_history(
    State(state): State<AppState>,
    auth: Authenticated,
    ApiQuery(query): ApiQuery<HistoryQuery>,
) -> AppResult<Json<HistoryBody>> {
    let (limit, cursor) = history::parse_page(query.limit.as_deref(), query.cursor.as_deref())?;
    let page = history::list(&state, auth.principal(), limit, cursor).await?;
    Ok(Json(HistoryBody {
        entries: page
            .entries
            .into_iter()
            .map(HistoryEntryBody::from)
            .collect(),
        next_cursor: page.next_cursor,
    }))
}

pub async fn clear_history(
    State(state): State<AppState>,
    auth: Authenticated,
) -> AppResult<StatusCode> {
    history::clear(&state, auth.principal()).await?;
    Ok(StatusCode::NO_CONTENT)
}
