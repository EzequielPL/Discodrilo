//! Lectura de archivos de un share: listado, información, búsqueda, descarga con
//! `Range`, ZIP en dos pasos y visor (RF-4, RF-6, RF-9, RF-10, ADR 0019, 0024,
//! 0027). Los handlers
//! solo traducen HTTP; la autorización está en los dominios.

use axum::body::Body;
use axum::extract::{Path, State};
use axum::http::header::{
    ACCEPT_RANGES, ALLOW, CACHE_CONTROL, CONTENT_DISPOSITION, CONTENT_LENGTH, CONTENT_RANGE,
    CONTENT_SECURITY_POLICY, CONTENT_TYPE, ETAG, IF_RANGE, LAST_MODIFIED, RANGE, REFERRER_POLICY,
};
use axum::http::{HeaderMap, HeaderName, HeaderValue, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use rmcp::schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use super::extract::{ApiJson, ApiQuery, Authenticated};
use crate::db;
use crate::downloads::{self, archive, RangePlan};
use crate::error::{AppError, AppResult, ErrorCode};
use crate::filesystem::{Entry, EntryKind};
use crate::preview;
use crate::search::{self, LimitReason};
use crate::shares::browse::{self, ListOptions};
use crate::AppState;

const NOSNIFF: (HeaderName, HeaderValue) = (
    HeaderName::from_static("x-content-type-options"),
    HeaderValue::from_static("nosniff"),
);

/// Valores de `kind` (solo para el `outputSchema` de MCP).
#[derive(JsonSchema)]
#[schemars(crate = "rmcp::schemars", rename_all = "lowercase")]
#[allow(dead_code)]
enum KindSchema {
    File,
    Dir,
    Other,
}

/// Valores de `limit_reason` (solo para el `outputSchema` de MCP).
#[derive(JsonSchema)]
#[schemars(crate = "rmcp::schemars", rename_all = "lowercase")]
#[allow(dead_code)]
enum LimitReasonSchema {
    Count,
    Timeout,
}

/// Entrada tal como la ve el cliente (REST y MCP; el esquema es el `outputSchema`
/// de las herramientas MCP).
#[derive(Serialize, JsonSchema)]
#[schemars(crate = "rmcp::schemars")]
pub struct EntryBody {
    name: String,
    /// Ruta relativa al share, separada por `/` (`""` es la raíz).
    path: String,
    /// `file`, `dir` u `other` (enlace deshabilitado o archivo especial).
    #[schemars(with = "KindSchema")]
    kind: &'static str,
    /// Bytes (solo archivos).
    size: Option<u64>,
    /// Fecha de modificación (RFC 3339, UTC).
    modified: Option<String>,
    mime: Option<String>,
    symlink: bool,
    /// No se puede abrir ni seguir (symlink externo, roto u oculto).
    disabled: bool,
}

impl From<Entry> for EntryBody {
    fn from(entry: Entry) -> Self {
        let kind = match entry.kind {
            EntryKind::File => "file",
            EntryKind::Dir => "dir",
            EntryKind::Other => "other",
        };
        Self {
            mime: (entry.kind == EntryKind::File).then(|| downloads::mime_for(&entry.name)),
            path: entry.path.to_string(),
            modified: entry.modified.map(db::timestamp),
            name: entry.name,
            kind,
            size: entry.size,
            symlink: entry.symlink,
            disabled: entry.disabled,
        }
    }
}

#[derive(Deserialize)]
pub struct PathQuery {
    #[serde(default)]
    path: String,
}

#[derive(Deserialize)]
pub struct ListQuery {
    #[serde(default)]
    path: String,
    sort: Option<String>,
    order: Option<String>,
    limit: Option<String>,
    cursor: Option<String>,
}

#[derive(Serialize, JsonSchema)]
#[schemars(crate = "rmcp::schemars")]
pub struct ListBody {
    path: String,
    entries: Vec<EntryBody>,
    next_cursor: Option<String>,
    total: usize,
    /// Cuántas son carpetas. Van siempre primero.
    folders: usize,
}

pub async fn list_entries(
    State(state): State<AppState>,
    auth: Authenticated,
    Path(share_id): Path<String>,
    ApiQuery(query): ApiQuery<ListQuery>,
) -> AppResult<Json<ListBody>> {
    let options = ListOptions::parse(
        query.sort.as_deref(),
        query.order.as_deref(),
        query.limit.as_deref(),
        query.cursor.as_deref(),
    )?;
    let listing = browse::list(&state, auth.principal(), &share_id, &query.path, options).await?;
    Ok(Json(listing.into()))
}

impl From<browse::Listing> for ListBody {
    fn from(listing: browse::Listing) -> Self {
        Self {
            path: listing.path.to_string(),
            entries: listing.entries.into_iter().map(EntryBody::from).collect(),
            next_cursor: listing.next_cursor,
            total: listing.total,
            folders: listing.folders,
        }
    }
}

pub async fn entry_info(
    State(state): State<AppState>,
    auth: Authenticated,
    Path(share_id): Path<String>,
    ApiQuery(query): ApiQuery<PathQuery>,
) -> AppResult<Json<EntryBody>> {
    let entry = browse::info(&state, auth.principal(), &share_id, &query.path).await?;
    Ok(Json(entry.into()))
}

#[derive(Deserialize)]
pub struct SearchQuery {
    #[serde(default)]
    q: String,
    /// Carpeta por la que empezar; no limita la búsqueda.
    #[serde(default)]
    from: String,
}

#[derive(Serialize, JsonSchema)]
#[schemars(crate = "rmcp::schemars")]
pub struct SearchBody {
    query: String,
    results: Vec<EntryBody>,
    truncated: bool,
    /// `count` (200 resultados) o `timeout` (10 s); `null` si está completa.
    #[schemars(with = "Option<LimitReasonSchema>")]
    limit_reason: Option<LimitReason>,
}

impl From<search::SearchOutcome> for SearchBody {
    fn from(found: search::SearchOutcome) -> Self {
        Self {
            query: found.query,
            results: found.results.into_iter().map(EntryBody::from).collect(),
            truncated: found.truncated,
            limit_reason: found.limit_reason,
        }
    }
}

pub async fn search(
    State(state): State<AppState>,
    auth: Authenticated,
    Path(share_id): Path<String>,
    ApiQuery(query): ApiQuery<SearchQuery>,
) -> AppResult<Json<SearchBody>> {
    let found = search::search(&state, auth.principal(), &share_id, &query.q, &query.from).await?;
    Ok(Json(found.into()))
}

fn header_value(value: &str) -> AppResult<HeaderValue> {
    HeaderValue::from_str(value).map_err(AppError::internal)
}

/// Descarga directa. Se mantiene el `Cache-Control: no-store` de la API.
pub async fn download(
    State(state): State<AppState>,
    auth: Authenticated,
    method: Method,
    Path(share_id): Path<String>,
    ApiQuery(query): ApiQuery<PathQuery>,
    headers: HeaderMap,
) -> AppResult<Response> {
    let opened = downloads::open(&state, auth.principal(), &share_id, &query.path).await?;
    let disposition = downloads::content_disposition(&opened.entry.name);
    serve_file(
        &method,
        &headers,
        opened,
        None,
        &disposition,
        HeaderMap::new(),
    )
}

/// Cabeceras de seguridad del visor (ADR 0027 §3), salvo `Content-Disposition`.
/// `Cache-Control` sustituye al `no-store` de la API: el navegador puede guardar
/// el contenido, pero siempre lo revalida.
fn preview_headers() -> HeaderMap {
    let mut headers = HeaderMap::new();
    headers.insert(
        CONTENT_SECURITY_POLICY,
        HeaderValue::from_static(preview::CONTENT_SECURITY_POLICY),
    );
    headers.insert(CACHE_CONTROL, HeaderValue::from_static("private, no-cache"));
    headers.insert(
        HeaderName::from_static("cross-origin-resource-policy"),
        HeaderValue::from_static("same-origin"),
    );
    headers.insert(REFERRER_POLICY, HeaderValue::from_static("no-referrer"));
    headers
}

/// Contenido para el visor (RF-9, ADR 0027). Mismas reglas de acceso, `Range`,
/// `ETag` e `If-Range` que la descarga; los errores llevan también `nosniff`.
pub async fn preview(
    State(state): State<AppState>,
    auth: Authenticated,
    method: Method,
    Path(share_id): Path<String>,
    ApiQuery(query): ApiQuery<PathQuery>,
    headers: HeaderMap,
) -> Response {
    let served = async {
        let opened = preview::open(&state, auth.principal(), &share_id, &query.path).await?;
        let disposition = downloads::inline_disposition(&opened.download.entry.name);
        serve_file(
            &method,
            &headers,
            opened.download,
            Some(opened.content_type),
            &disposition,
            preview_headers(),
        )
    }
    .await;
    let mut response = served.unwrap_or_else(IntoResponse::into_response);
    let (name, value) = NOSNIFF;
    response.headers_mut().insert(name, value);
    response
}

/// Responde con el archivo abierto: 200 completo, 206 con un rango o 416, según
/// `Range` e `If-Range` (ADR 0024 §5, §9). `HEAD` lleva las mismas cabeceras sin
/// cuerpo. `content_type` sustituye al MIME de la descarga; `extra` se añade a
/// las respuestas 200 y 206 (el 416 es un error común con `nosniff`).
fn serve_file(
    method: &Method,
    headers: &HeaderMap,
    opened: downloads::FileDownload,
    content_type: Option<&str>,
    disposition: &str,
    extra: HeaderMap,
) -> AppResult<Response> {
    let entry = &opened.entry;
    let size = entry.size.unwrap_or(0);
    let text = |name| {
        headers
            .get(name)
            .and_then(|v: &HeaderValue| v.to_str().ok())
    };
    let plan = downloads::plan_range(text(RANGE), text(IF_RANGE), entry);

    let mut response_headers = HeaderMap::new();
    response_headers.insert(ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    let (name, value) = NOSNIFF;
    response_headers.insert(name, value);
    if plan == RangePlan::Unsatisfiable {
        let mut response =
            AppError::new(ErrorCode::RangeNotSatisfiable, "El rango pedido no existe.")
                .into_response();
        response.headers_mut().extend(response_headers);
        response
            .headers_mut()
            .insert(CONTENT_RANGE, header_value(&format!("bytes */{size}"))?);
        return Ok(response);
    }
    response_headers.extend(extra);
    response_headers.insert(
        CONTENT_TYPE,
        header_value(content_type.unwrap_or(&opened.mime))?,
    );
    response_headers.insert(CONTENT_DISPOSITION, header_value(disposition)?);
    if let Some(etag) = entry.etag() {
        response_headers.insert(ETAG, header_value(&etag)?);
    }
    if let Some(date) = entry.modified.and_then(downloads::http_date) {
        response_headers.insert(LAST_MODIFIED, header_value(&date)?);
    }
    let (status, start, len) = match plan {
        RangePlan::Partial { start, end } => {
            response_headers.insert(
                CONTENT_RANGE,
                header_value(&format!("bytes {start}-{end}/{size}"))?,
            );
            (StatusCode::PARTIAL_CONTENT, start, end - start + 1)
        }
        _ => (StatusCode::OK, 0, size),
    };
    response_headers.insert(CONTENT_LENGTH, HeaderValue::from(len));
    let body = if *method == Method::HEAD {
        Body::empty()
    } else {
        Body::from_stream(downloads::file_stream(opened.file, start, len))
    };
    Ok((status, response_headers, body).into_response())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ArchiveRequest {
    paths: Vec<String>,
}

#[derive(Serialize)]
pub struct ArchiveBody {
    archive_id: String,
    expires_at: String,
    name: String,
}

pub async fn create_archive(
    State(state): State<AppState>,
    auth: Authenticated,
    Path(share_id): Path<String>,
    ApiJson(request): ApiJson<ArchiveRequest>,
) -> AppResult<(StatusCode, Json<ArchiveBody>)> {
    let ticket = archive::create(&state, &auth.session, &share_id, &request.paths).await?;
    Ok((
        StatusCode::CREATED,
        Json(ArchiveBody {
            archive_id: ticket.id,
            expires_at: db::timestamp(ticket.expires_at),
            name: ticket.name,
        }),
    ))
}

/// `HEAD` sobre un ZIP: 405 sin consumir el id ni empezar a escribir.
pub async fn archive_head() -> Response {
    (
        StatusCode::METHOD_NOT_ALLOWED,
        [(ALLOW, HeaderValue::from_static("GET"))],
    )
        .into_response()
}

pub async fn download_archive(
    State(state): State<AppState>,
    auth: Authenticated,
    Path((share_id, archive_id)): Path<(String, String)>,
) -> AppResult<Response> {
    let download = archive::start(&state, &auth.session, &share_id, &archive_id).await?;
    let (name, value) = NOSNIFF;
    Ok((
        [
            (CONTENT_TYPE, HeaderValue::from_static("application/zip")),
            (
                CONTENT_DISPOSITION,
                header_value(&downloads::content_disposition(&download.name))?,
            ),
            (name, value),
        ],
        Body::from_stream(download.body),
    )
        .into_response())
}
