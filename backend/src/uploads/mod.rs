//! Subida reanudable tus 1.0 (núcleo + creation + termination), plan de conflictos,
//! staging en `<share>/.discodrilo/uploads` y publicación atómica (RF-5, ADR 0005,
//! ADR 0026).
//!
//! Estados de una subida:
//! - `receiving`: acepta `PATCH`. El offset solo avanza tras recibir un cuerpo
//!   completo y hacer `fsync`; un cuerpo cortado se descarta.
//! - `committing`: se está publicando (anotado antes del `rename`).
//! - `conflict`: el destino estaba ocupado al publicar; conserva el staging y espera
//!   `finish` con otra política.
//! - `terminating`: se está borrando (anotado antes de tocar el disco).
//! - `completed`: publicada; el registro se conserva 24 h para respuestas
//!   idempotentes.
//!
//! SQLite y el disco no comparten transacción: el estado se anota antes de tocar el
//! disco y la conciliación al arrancar ([`reconcile`]) completa o deshace lo que
//! quedó a medias. Un candado en memoria por subida impide dos `PATCH` (o `finish`)
//! a la vez.
//!
//! Lo que termina (publicado, cancelado o abandonado) queda en el historial del
//! usuario ([`history`]).

pub mod history;
pub mod write;

use std::collections::HashSet;
use std::fmt::Display;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration as StdDuration, SystemTime};

use axum::body::Bytes;
use base64::Engine;
use futures_util::{Stream, StreamExt};
use time::{Duration, OffsetDateTime};

use crate::auth::Principal;
use crate::db::uploads::{self as uploads_db, UploadRow};
use crate::db::{self, users as users_db, Db};
use crate::error::{AppError, AppResult, ErrorCode};
use crate::filesystem::staging::{
    PublishConflict, PublishPolicy, Published, Staging, TargetFile, TargetState,
};
use crate::filesystem::{validate_new_name, FsError, PathError, SharePath, ShareRoot};
use crate::permissions::Capability;
use crate::shares::{access, ShareAccess};
use crate::AppState;
use history::UploadResult;

/// Versión del protocolo tus admitida.
pub const TUS_VERSION: &str = "1.0.0";
/// Extensiones tus admitidas (ADR 0026 §1).
pub const TUS_EXTENSIONS: &str = "creation,termination";
/// Horas sin actividad válida antes de borrar una subida (RF-5).
pub const RETENTION_HOURS: i64 = 24;
/// Entradas máximas de un plan de subida.
pub const MAX_PLAN_FILES: usize = 10_000;
/// Tiempo máximo sin recibir datos dentro de un `PATCH` antes de darlo por cortado.
/// Tras un corte de red el `PATCH` viejo retiene el candado hasta entonces; los
/// reintentos del cliente (423) cubren más que este plazo.
pub const BODY_IDLE_TIMEOUT: StdDuration = StdDuration::from_secs(20);
/// Subidas sin completar (`receiving`, `committing`, `conflict`, `terminating`) que
/// puede tener a la vez un usuario.
pub const MAX_ACTIVE_UPLOADS_PER_USER: u64 = 1000;
/// Tiempo tras la última petición en el que una subida cuenta como en curso: entre un
/// `PATCH` y el siguiente nadie la tiene ocupada.
const ACTIVE_GRACE: Duration = Duration::seconds(3);
/// Espera máxima de `DELETE` a que termine un `PATCH` en curso.
const TERMINATE_WAIT: StdDuration = StdDuration::from_secs(10);
/// Nombres de sistema que nunca se suben (RF-5), en minúsculas; además, `._*`.
const EXCLUDED_NAMES: [&str; 3] = [".ds_store", "thumbs.db", "desktop.ini"];

// --- Tipos ----------------------------------------------------------------------------

/// Estado de una subida.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UploadState {
    Receiving,
    Committing,
    Conflict,
    Terminating,
    Completed,
}

impl UploadState {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Receiving => "receiving",
            Self::Committing => "committing",
            Self::Conflict => "conflict",
            Self::Terminating => "terminating",
            Self::Completed => "completed",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "receiving" => Some(Self::Receiving),
            "committing" => Some(Self::Committing),
            "conflict" => Some(Self::Conflict),
            "terminating" => Some(Self::Terminating),
            "completed" => Some(Self::Completed),
            _ => None,
        }
    }
}

/// Política si el nombre final existe al publicar. «Omitir» no crea subida.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Policy {
    Fail,
    Replace,
    Rename,
}

impl Policy {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Fail => "fail",
            Self::Replace => "replace",
            Self::Rename => "rename",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "fail" => Some(Self::Fail),
            "replace" => Some(Self::Replace),
            "rename" => Some(Self::Rename),
            _ => None,
        }
    }
}

impl From<Policy> for PublishPolicy {
    fn from(policy: Policy) -> Self {
        match policy {
            Policy::Fail => Self::Fail,
            Policy::Replace => Self::Replace,
            Policy::Rename => Self::Rename,
        }
    }
}

/// Motivo de un conflicto al publicar.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ConflictReason {
    /// Existe un archivo con ese nombre (se puede reemplazar o renombrar).
    Exists,
    /// Hay una carpeta o un symlink con ese nombre (solo renombrar).
    IsDirectory,
    /// Un componente de la carpeta destino es un archivo o un symlink.
    ParentOccupied,
    /// Ningún nombre libre cabe en 255 bytes.
    NameTooLong,
}

impl ConflictReason {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Exists => "exists",
            Self::IsDirectory => "is_directory",
            Self::ParentOccupied => "parent_occupied",
            Self::NameTooLong => "name_too_long",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "exists" => Some(Self::Exists),
            "is_directory" => Some(Self::IsDirectory),
            "parent_occupied" => Some(Self::ParentOccupied),
            "name_too_long" => Some(Self::NameTooLong),
            _ => None,
        }
    }

    fn message(self) -> &'static str {
        match self {
            Self::Exists => "Ya existe un archivo con ese nombre.",
            Self::IsDirectory => {
                "Hay una carpeta o un enlace con ese nombre; no se puede reemplazar."
            }
            Self::ParentOccupied => {
                "Un archivo o un enlace ocupa el lugar de una carpeta de la ruta de destino."
            }
            Self::NameTooLong => "No hay un nombre libre que quepa en 255 bytes.",
        }
    }
}

impl From<PublishConflict> for ConflictReason {
    fn from(conflict: PublishConflict) -> Self {
        match conflict {
            PublishConflict::Exists => Self::Exists,
            PublishConflict::IsDirectory => Self::IsDirectory,
            PublishConflict::ParentOccupied => Self::ParentOccupied,
            PublishConflict::NameTooLong => Self::NameTooLong,
        }
    }
}

/// Subida tal como la ve su creador.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Upload {
    pub id: String,
    pub share_id: String,
    pub path: String,
    pub length: u64,
    pub offset: u64,
    /// Nunca `terminating` (una subida que se está borrando ya no existe).
    pub state: UploadState,
    pub policy: Policy,
    pub final_path: Option<String>,
    /// Solo en `conflict`.
    pub conflict: Option<ConflictReason>,
}

impl From<UploadRow> for Upload {
    fn from(row: UploadRow) -> Self {
        Self {
            conflict: row.conflict.filter(|_| row.state == UploadState::Conflict),
            id: row.id,
            share_id: row.share_id,
            path: row.target_path,
            length: row.length,
            offset: row.offset,
            state: row.state,
            policy: row.policy,
            final_path: row.final_path,
        }
    }
}

/// Subida sin completar en la lista de su creador (ADR 0026 §30).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UnfinishedUpload {
    pub upload: Upload,
    /// Se está enviando ahora mismo, desde este navegador o desde otro.
    pub active: bool,
    /// Cuándo se borra si nadie la continúa.
    pub expires_at: String,
}

/// Destino y política leídos de `Upload-Metadata`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Metadata {
    pub share_id: String,
    pub path: String,
    pub policy: Policy,
}

/// Petición de creación (`POST /uploads`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewUpload {
    pub metadata: Metadata,
    pub length: u64,
}

// --- Cabeceras tus (puras) -------------------------------------------------------------

/// Entero no negativo de una cabecera tus (`Upload-Length`, `Upload-Offset`): solo
/// dígitos y como mucho `i64::MAX` (lo que guarda SQLite).
pub fn parse_size(raw: Option<&str>, header: &str) -> AppResult<u64> {
    let raw = raw.ok_or_else(|| AppError::invalid(format!("Falta la cabecera {header}.")))?;
    let raw = raw.trim();
    if raw.is_empty() || !raw.bytes().all(|b| b.is_ascii_digit()) {
        return Err(AppError::invalid(format!(
            "La cabecera {header} debe ser un entero no negativo."
        )));
    }
    raw.parse::<u64>()
        .ok()
        .filter(|n| i64::try_from(*n).is_ok())
        .ok_or_else(|| AppError::invalid(format!("La cabecera {header} es demasiado grande.")))
}

/// Lee `Upload-Metadata` (tus 1.0: pares `clave valor-base64` separados por comas).
/// Exige `share_id`, `path` y `policy`; `filename` y otras claves se ignoran.
pub fn parse_metadata(raw: Option<&str>) -> AppResult<Metadata> {
    let raw = raw.ok_or_else(|| AppError::invalid("Falta la cabecera Upload-Metadata."))?;
    let bad = || AppError::invalid("La cabecera Upload-Metadata no es válida.");
    let mut seen = HashSet::new();
    let (mut share_id, mut path, mut policy) = (None, None, None);
    for pair in raw.split(',') {
        let pair = pair.trim();
        let (key, value) = match pair.split_once(' ') {
            Some((key, value)) => (key, Some(value.trim())),
            None => (pair, None),
        };
        if key.is_empty() || !seen.insert(key) {
            return Err(bad());
        }
        let value = match value {
            Some(value) => Some(decode_base64(value).ok_or_else(bad)?),
            None => None,
        };
        match key {
            "share_id" => share_id = value,
            "path" => path = value,
            "policy" => policy = value,
            _ => {}
        }
    }
    let required = |value: Option<String>, key: &str| {
        value
            .filter(|v| !v.is_empty())
            .ok_or_else(|| AppError::invalid(format!("Falta «{key}» en Upload-Metadata.")))
    };
    let share_id = required(share_id, "share_id")?;
    let path = required(path, "path")?;
    let policy = Policy::parse(&required(policy, "policy")?)
        .ok_or_else(|| AppError::invalid("La política debe ser fail, replace o rename."))?;
    Ok(Metadata {
        share_id,
        path,
        policy,
    })
}

/// `Upload-Metadata` de una subida (la exige tus 1.0 en `HEAD`): las claves que usa
/// el servidor. `filename` y las demás se ignoran al crear y no se guardan.
pub fn format_metadata(upload: &Upload) -> String {
    use base64::engine::general_purpose::STANDARD;
    let pair = |key: &str, value: &str| format!("{key} {}", STANDARD.encode(value));
    [
        pair("share_id", &upload.share_id),
        pair("path", &upload.path),
        pair("policy", upload.policy.as_str()),
    ]
    .join(",")
}

fn decode_base64(value: &str) -> Option<String> {
    use base64::engine::general_purpose::{STANDARD, STANDARD_NO_PAD};
    let bytes = STANDARD
        .decode(value)
        .or_else(|_| STANDARD_NO_PAD.decode(value))
        .ok()?;
    String::from_utf8(bytes).ok()
}

// --- Rutas de destino (puras) ---------------------------------------------------------

/// Nombre de sistema que nunca se sube (RF-5): `.DS_Store`, `Thumbs.db`,
/// `desktop.ini` y `._*`, sin distinguir mayúsculas.
pub fn is_excluded_name(name: &str) -> bool {
    let lower = name.to_lowercase();
    EXCLUDED_NAMES.contains(&lower.as_str()) || lower.starts_with("._")
}

/// Por qué no se acepta una ruta de destino.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PathRejection {
    /// Algún componente es un nombre de sistema excluido.
    Excluded,
    /// En la raíz, un nombre que usa el sistema de Windows.
    System,
    /// Ruta mal formada, raíz, componente oculto o nombre no válido (ADR 0025 §1).
    Invalid,
}

impl From<PathRejection> for AppError {
    fn from(rejection: PathRejection) -> Self {
        match rejection {
            PathRejection::Excluded => AppError::invalid(
                "Los archivos de sistema (.DS_Store, Thumbs.db, desktop.ini, ._*) no se suben.",
            ),
            PathRejection::System => PathError::SystemName.into(),
            PathRejection::Invalid => AppError::invalid(
                "Ruta de destino no válida: cada parte debe ser un nombre válido, sin «..», «\\» ni «.» inicial.",
            ),
        }
    }
}

/// Valida la ruta de destino de una subida: relativa, no vacía, sin componentes
/// ocultos, excluidos ni del sistema de Windows, y cada componente un nombre nuevo
/// válido.
pub fn target_path(raw: &str) -> Result<SharePath, PathRejection> {
    if raw.split('/').any(is_excluded_name) {
        return Err(PathRejection::Excluded);
    }
    let path = SharePath::parse(raw).map_err(|error| match error {
        PathError::System => PathRejection::System,
        _ => PathRejection::Invalid,
    })?;
    if path.is_root() {
        return Err(PathRejection::Invalid);
    }
    for component in path.components() {
        validate_new_name(component).map_err(|_| PathRejection::Invalid)?;
    }
    Ok(path)
}

// --- Candado en memoria ---------------------------------------------------------------

/// Subidas con una petición que escribe o publica en curso (ADR 0026 §7).
#[derive(Debug, Default)]
pub struct Locks {
    held: Mutex<HashSet<String>>,
    released: tokio::sync::Notify,
}

/// Mientras vive, la subida está ocupada.
#[derive(Debug)]
pub struct LockGuard {
    locks: Arc<Locks>,
    id: String,
}

impl Drop for LockGuard {
    fn drop(&mut self) {
        self.locks
            .held
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .remove(&self.id);
        self.locks.released.notify_waiters();
    }
}

impl Locks {
    /// Ocupa la subida si está libre.
    pub fn try_lock(self: &Arc<Self>, id: &str) -> Option<LockGuard> {
        let mut held = self.held.lock().unwrap_or_else(PoisonError::into_inner);
        held.insert(id.to_owned()).then(|| LockGuard {
            locks: self.clone(),
            id: id.to_owned(),
        })
    }

    /// Si alguna petición tiene ocupada la subida.
    fn is_locked(&self, id: &str) -> bool {
        self.held
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .contains(id)
    }

    /// Espera como mucho `wait` a que la subida quede libre.
    async fn lock_within(self: &Arc<Self>, id: &str, wait: StdDuration) -> Option<LockGuard> {
        let deadline = tokio::time::Instant::now() + wait;
        loop {
            let notified = self.released.notified();
            tokio::pin!(notified);
            // Se registra antes de comprobar para no perder una liberación.
            notified.as_mut().enable();
            if let Some(guard) = self.try_lock(id) {
                return Some(guard);
            }
            if tokio::time::timeout_at(deadline, notified).await.is_err() {
                return None;
            }
        }
    }
}

/// Candado ocupado: 423 Locked, que los clientes tus reintentan.
fn busy() -> AppError {
    AppError::new(
        ErrorCode::UploadLocked,
        "La subida está recibiendo otro fragmento; inténtalo de nuevo en unos segundos.",
    )
}

// --- Auxiliares ----------------------------------------------------------------------

fn expiry(now: OffsetDateTime) -> String {
    db::timestamp(now + Duration::hours(RETENTION_HOURS))
}

async fn touch(state: &AppState, id: &str) -> AppResult<()> {
    let now = state.clock.now();
    uploads_db::touch(&state.db, id, &db::timestamp(now), &expiry(now)).await?;
    Ok(())
}

/// Subida del usuario. Si no existe, es de otro usuario o se está borrando: 404.
async fn owned(state: &AppState, principal: &Principal, id: &str) -> AppResult<UploadRow> {
    match uploads_db::get(&state.db, id).await? {
        Some(row) if row.user_id == principal.user_id && row.state != UploadState::Terminating => {
            Ok(row)
        }
        _ => Err(AppError::not_found()),
    }
}

fn stored_path(row: &UploadRow) -> AppResult<SharePath> {
    SharePath::parse(&row.target_path).map_err(|error| match error {
        // Empezada con una versión anterior, que aún la admitía.
        PathError::System => PathError::SystemName.into(),
        _ => AppError::internal(format!("ruta guardada no válida en la subida {}", row.id)),
    })
}

async fn free_space(access: &ShareAccess) -> AppResult<Option<u64>> {
    Ok(access.space().await?.map(|space| space.free))
}

async fn blocking<T: Send + 'static>(
    root: &Arc<ShareRoot>,
    work: impl FnOnce(&ShareRoot) -> Result<T, FsError> + Send + 'static,
) -> AppResult<T> {
    let root = root.clone();
    tokio::task::spawn_blocking(move || work(&root))
        .await
        .map_err(AppError::internal)?
        .map_err(AppError::from)
}

/// Raíz de un share montado y escribible, sin comprobar permisos (terminar una
/// subida propia no los necesita, ADR 0026 §7).
fn writable_root(state: &AppState, share_id: &str) -> AppResult<Arc<ShareRoot>> {
    let registry = state.shares.current();
    let share = registry.known(share_id).ok_or_else(AppError::not_found)?;
    if share.read_only {
        return Err(AppError::new(
            ErrorCode::ShareReadOnly,
            "La carpeta compartida es de solo lectura.",
        ));
    }
    registry.known_root(share_id).ok_or_else(|| {
        AppError::new(
            ErrorCode::ShareUnavailable,
            "La carpeta compartida no está montada.",
        )
    })
}

// --- Crear ----------------------------------------------------------------------------

/// `POST /uploads`: anota la subida y crea su staging. Con longitud 0 publica en el
/// momento.
pub async fn create(
    state: &AppState,
    principal: &Principal,
    request: NewUpload,
) -> AppResult<Upload> {
    let Metadata {
        share_id,
        path,
        policy,
    } = request.metadata;
    let access = access(state, principal, &share_id, Capability::Modify).await?;
    let target = target_path(&path)?;
    if let Some(free) = free_space(&access).await? {
        if request.length > free {
            return Err(AppError::new(
                ErrorCode::InsufficientStorage,
                "No hay espacio suficiente en el disco para esta subida.",
            ));
        }
    }
    if uploads_db::count_unfinished(&state.db, &principal.user_id).await?
        >= MAX_ACTIVE_UPLOADS_PER_USER
    {
        return Err(AppError::new(
            ErrorCode::TooManyUploads,
            "Tienes demasiadas subidas sin terminar (máximo 1000); termina o cancela alguna.",
        ));
    }
    let now = state.clock.now();
    let row = UploadRow {
        id: db::new_id(),
        user_id: principal.user_id.clone(),
        share_id: share_id.clone(),
        target_path: target.to_string(),
        staging_name: db::new_id(),
        length: request.length,
        offset: 0,
        policy,
        state: UploadState::Receiving,
        created_at: db::timestamp(now),
        last_activity_at: db::timestamp(now),
        expires_at: expiry(now),
        final_path: None,
        conflict: None,
    };
    // 1. Anotar antes de tocar el disco.
    if !uploads_db::insert(&state.db, &row).await? {
        return Err(AppError::conflict(
            "Ya hay otra subida en curso hacia ese destino.",
        ));
    }
    // 2. Crear el staging. Si falla, se borra la anotación.
    let staging = row.staging_name.clone();
    if let Err(error) = access.run(move |root| root.create_staging(&staging)).await {
        if let Err(db_error) = uploads_db::delete(&state.db, &row.id).await {
            tracing::warn!(%db_error, upload = %row.id, "no se pudo deshacer la anotación");
        }
        return Err(error);
    }
    // 3. Longitud 0: no habrá `PATCH`; se publica ya.
    if row.length == 0 {
        let _guard = state.upload_locks.try_lock(&row.id);
        if let Err(error) = publish(state, &access, &row, UploadState::Receiving, policy).await {
            // Quien llama no llega a conocer el id: no se deja nada a medias.
            if let Err(cleanup) = discard(state, &access.root, &row, None).await {
                tracing::warn!(?cleanup, upload = %row.id, "no se pudo limpiar la subida");
            }
            return Err(error);
        }
    }
    let row = uploads_db::get(&state.db, &row.id)
        .await?
        .ok_or_else(AppError::not_found)?;
    Ok(row.into())
}

// --- Publicar -------------------------------------------------------------------------

/// `from` → `committing` → `rename` → `completed` o `conflict`. Si el disco falla
/// sin conflicto, vuelve a `from` (se puede reintentar con `finish`) y devuelve el
/// error. Quien llama tiene el candado de la subida.
async fn publish(
    state: &AppState,
    access: &ShareAccess,
    row: &UploadRow,
    from: UploadState,
    policy: Policy,
) -> AppResult<UploadRow> {
    // Antes de cambiar el estado: si la ruta no vale, la subida aún se puede cancelar.
    let target = stored_path(row)?;
    if !uploads_db::begin_commit(&state.db, &row.id, from, policy).await? {
        return Err(AppError::conflict(
            "La subida cambió de estado; consulta su estado.",
        ));
    }
    let staging = row.staging_name.clone();
    let result = access
        .run(move |root| root.publish_staging(&staging, &target, policy.into()))
        .await;
    match result {
        Ok(Published::Done(path)) => {
            let now = state.clock.now();
            uploads_db::complete(
                &state.db,
                &row.id,
                Some(&path.to_string()),
                &db::timestamp(now),
                &expiry(now),
            )
            .await?;
        }
        Ok(Published::Conflict(reason)) => {
            uploads_db::set_conflict(&state.db, &row.id, reason.into()).await?;
        }
        Err(error) => {
            if let Err(db_error) = uploads_db::revert(&state.db, &row.id, from).await {
                // La conciliación al arrancar lo resolverá según el disco.
                tracing::warn!(%db_error, upload = %row.id, "no se pudo deshacer la publicación");
            }
            return Err(error);
        }
    }
    uploads_db::get(&state.db, &row.id)
        .await?
        .ok_or_else(AppError::not_found)
}

// --- Recibir datos (PATCH) -------------------------------------------------------------

/// `PATCH /uploads/{id}`: añade el cuerpo en `offset`, que debe ser el confirmado.
/// Devuelve el offset nuevo. Si llega al final, publica en la misma petición (un
/// conflicto no es un error: la subida queda en `conflict`).
pub async fn append<S, E>(
    state: &AppState,
    principal: &Principal,
    id: &str,
    offset: u64,
    content_length: Option<u64>,
    body: S,
) -> AppResult<u64>
where
    S: Stream<Item = Result<Bytes, E>> + Send + Unpin + 'static,
    E: Display + Send + 'static,
{
    owned(state, principal, id).await?;
    let guard = state.upload_locks.try_lock(id).ok_or_else(busy)?;
    // Recargar con el candado: otra petición pudo cambiarla.
    let row = owned(state, principal, id).await?;
    if row.state != UploadState::Receiving {
        return Err(AppError::conflict(
            "La subida ya no admite datos; consulta su estado.",
        ));
    }
    // Revalida `editar` y el montaje escribible en cada petición (ADR 0026 §7).
    let access = access(state, principal, &row.share_id, Capability::Modify).await?;
    if offset != row.offset {
        return Err(AppError::conflict(
            "Upload-Offset no coincide con el offset confirmado; consúltalo con HEAD.",
        ));
    }
    let remaining = row.length - row.offset;
    if content_length.is_some_and(|n| n > remaining) {
        return Err(too_long());
    }
    touch(state, id).await?;
    // Se recibe y se publica en una tarea aparte: si el cliente se va y la petición
    // se cancela (incluso tras enviar el último byte), la tarea termina igual (deja
    // el staging en el offset confirmado o publica) y suelta el candado al acabar.
    let state = state.clone();
    let principal = principal.clone();
    let task = tokio::spawn(async move {
        let _guard = guard;
        let new_offset = receive(&state, &access, &row, body).await?;
        if new_offset == row.length {
            // Recibir el cuerpo pudo tardar: se autoriza otra vez antes de publicar.
            let access = reauthorize(&state, &principal, &row.share_id).await?;
            let row = UploadRow {
                offset: new_offset,
                ..row
            };
            publish(&state, &access, &row, UploadState::Receiving, row.policy).await?;
        }
        Ok(new_offset)
    });
    task.await.map_err(AppError::internal)?
}

/// Vuelve a autorizar `editar` con el rol y los permisos actuales del usuario, no
/// con los que tenía al empezar la petición (ADR 0026 §3).
async fn reauthorize(
    state: &AppState,
    principal: &Principal,
    share_id: &str,
) -> AppResult<ShareAccess> {
    let user = users_db::find_by_id(&state.db, &principal.user_id)
        .await?
        .ok_or_else(AppError::forbidden)?;
    let current = Principal {
        role: user.role,
        ..principal.clone()
    };
    access(state, &current, share_id, Capability::Modify).await
}

/// Cuerpo detenido o cortado: 408, reintentable desde el offset confirmado.
fn interrupted(message: &'static str) -> AppError {
    AppError::new(ErrorCode::TransferInterrupted, message)
}

fn too_long() -> AppError {
    AppError::invalid("El fragmento supera la longitud declarada de la subida.")
}

/// Escribe el cuerpo en el staging, lo confirma con `fsync` y avanza el offset. Si
/// el cuerpo se corta, excede la longitud o el disco falla, vuelve al offset
/// confirmado.
async fn receive<S, E>(
    state: &AppState,
    access: &ShareAccess,
    row: &UploadRow,
    mut body: S,
) -> AppResult<u64>
where
    S: Stream<Item = Result<Bytes, E>> + Send + Unpin + 'static,
    E: Display + Send + 'static,
{
    let staging = row.staging_name.clone();
    let offset = row.offset;
    let opened = access
        .run(move |root| root.open_staging(&staging, offset))
        .await?;
    let mut file = match opened {
        Staging::Ready(file) => file,
        Staging::Short(len) => {
            // Se perdieron bytes confirmados (no debería pasar tras `fsync`): se
            // baja el offset para que el cliente los reenvíe.
            uploads_db::set_offset(&state.db, &row.id, len).await?;
            return Err(AppError::conflict(
                "Falta parte de la subida en el servidor; consulta el offset y reanuda.",
            ));
        }
    };
    let remaining = row.length - offset;
    let mut written = 0u64;
    let failure = loop {
        let chunk = match tokio::time::timeout(BODY_IDLE_TIMEOUT, body.next()).await {
            Err(_) => break Some(interrupted("La transferencia se detuvo; reanúdala.")),
            Ok(None) => break None,
            Ok(Some(Err(error))) => {
                tracing::debug!(%error, upload = %row.id, "cuerpo cortado");
                break Some(interrupted("La transferencia se cortó; reanúdala."));
            }
            Ok(Some(Ok(chunk))) => chunk,
        };
        let len = chunk.len() as u64;
        if len > remaining - written {
            break Some(too_long());
        }
        if let Err(error) = file.write(&chunk).await {
            // Antes de responder se lee (y descarta) lo que falta del cuerpo: si se
            // responde a mitad, la conexión se cierra y el navegador ve un corte de
            // red en lugar del 507 (disco lleno) y reintenta como «sin conexión».
            drain(&mut body, remaining - written - len).await;
            break Some(error.into());
        }
        written += len;
    };
    let failure = match failure {
        None => file.commit().await.err().map(AppError::from),
        some => some,
    };
    if let Some(error) = failure {
        if let Err(rollback) = file.rollback().await {
            // La próxima petición recorta el staging al abrirlo.
            tracing::warn!(?rollback, upload = %row.id, "no se pudo recortar el staging");
        }
        return Err(error);
    }
    drop(file);
    let new_offset = offset + written;
    let now = state.clock.now();
    if !uploads_db::advance(
        &state.db,
        &row.id,
        offset,
        new_offset,
        &db::timestamp(now),
        &expiry(now),
    )
    .await?
    {
        return Err(AppError::conflict(
            "La subida cambió de estado; consulta su estado.",
        ));
    }
    Ok(new_offset)
}

/// Lee y descarta hasta `limit` bytes más del cuerpo, con el mismo plazo por
/// trozo que al recibir. Devuelve si el cuerpo terminó; si se pasa del límite, se
/// detiene o se corta, deja de leer (y la conexión se cerrará al responder).
async fn drain<S, E>(body: &mut S, limit: u64) -> bool
where
    S: Stream<Item = Result<Bytes, E>> + Unpin,
{
    let mut left = limit;
    loop {
        match tokio::time::timeout(BODY_IDLE_TIMEOUT, body.next()).await {
            Ok(None) => return true,
            Ok(Some(Ok(chunk))) if chunk.len() as u64 <= left => left -= chunk.len() as u64,
            _ => return false,
        }
    }
}

// --- Consultar ------------------------------------------------------------------------

/// `HEAD` y `GET /uploads/{id}`: solo su creador. No exige permisos para poder ver
/// el estado (y terminarla) aunque se los hayan retirado.
pub async fn status(state: &AppState, principal: &Principal, id: &str) -> AppResult<Upload> {
    Ok(owned(state, principal, id).await?.into())
}

/// Subidas sin completar del usuario (como mucho [`MAX_ACTIVE_UPLOADS_PER_USER`]), para
/// seguirlas, decidirlas o cancelarlas desde cualquier navegador. Como en [`status`],
/// solo las propias y aunque ya no tenga permiso.
pub async fn unfinished(
    state: &AppState,
    principal: &Principal,
) -> AppResult<Vec<UnfinishedUpload>> {
    let recent = db::timestamp(state.clock.now() - ACTIVE_GRACE);
    let rows = uploads_db::unfinished(&state.db, &principal.user_id).await?;
    Ok(rows
        .into_iter()
        .map(|row| UnfinishedUpload {
            active: state.upload_locks.is_locked(&row.id)
                || (row.state == UploadState::Receiving && row.last_activity_at > recent),
            expires_at: row.expires_at.clone(),
            upload: row.into(),
        })
        .collect())
}

// --- Terminar (DELETE) ----------------------------------------------------------------

/// Borra el staging (con `terminating` anotado antes) y luego la fila, que pasa al
/// historial con `result` (`None`: el cliente no llegó a conocer la subida).
async fn discard(
    state: &AppState,
    root: &Arc<ShareRoot>,
    row: &UploadRow,
    result: Option<UploadResult>,
) -> AppResult<()> {
    uploads_db::begin_terminate(&state.db, &row.id).await?;
    let staging = row.staging_name.clone();
    blocking(root, move |root| root.remove_staging(&staging)).await?;
    match result {
        Some(result) => forget(state, row, result).await,
        None => Ok(uploads_db::delete(&state.db, &row.id).await?),
    }
}

/// Borra la fila de una subida sin completar y la anota en el historial.
async fn forget(state: &AppState, row: &UploadRow, result: UploadResult) -> AppResult<()> {
    let now = db::timestamp(state.clock.now());
    uploads_db::delete_recorded(&state.db, &row.id, result, &now).await?;
    Ok(())
}

/// `DELETE /uploads/{id}`: el creador puede terminarla aunque ya no tenga permiso,
/// pero no en un montaje de solo lectura (no se puede borrar el staging).
pub async fn terminate(state: &AppState, principal: &Principal, id: &str) -> AppResult<()> {
    let row = match uploads_db::get(&state.db, id).await? {
        Some(row) if row.user_id == principal.user_id => row,
        _ => return Err(AppError::not_found()),
    };
    if row.state == UploadState::Completed {
        // Ya publicada: solo se olvida el registro; el archivo no se toca.
        uploads_db::delete(&state.db, id).await?;
        return Ok(());
    }
    let root = writable_root(state, &row.share_id)?;
    let _guard = state
        .upload_locks
        .lock_within(id, TERMINATE_WAIT)
        .await
        .ok_or_else(busy)?;
    let Some(row) = uploads_db::get(&state.db, id).await? else {
        return Err(AppError::not_found());
    };
    if row.state == UploadState::Completed {
        uploads_db::delete(&state.db, id).await?;
        return Ok(());
    }
    discard(state, &root, &row, Some(UploadResult::Cancelled)).await
}

// --- Decidir un conflicto (finish) ----------------------------------------------------

/// `POST /uploads/{id}/finish`: publica sin retransmitir con la política indicada.
/// Si sigue en conflicto → 409 y la subida queda en `conflict` con el motivo.
pub async fn finish(
    state: &AppState,
    principal: &Principal,
    id: &str,
    policy: Policy,
) -> AppResult<Upload> {
    let row = owned(state, principal, id).await?;
    if row.state == UploadState::Completed {
        return Ok(row.into());
    }
    let _guard = state.upload_locks.try_lock(id).ok_or_else(busy)?;
    let row = owned(state, principal, id).await?;
    if row.state == UploadState::Completed {
        return Ok(row.into());
    }
    if row.offset < row.length {
        return Err(AppError::conflict(
            "La subida no está completa; envía los bytes que faltan.",
        ));
    }
    let access = access(state, principal, &row.share_id, Capability::Modify).await?;
    touch(state, id).await?;
    if row.state == UploadState::Committing {
        // Publicación interrumpida entre el `rename` y la anotación: mismo criterio
        // que la conciliación al arrancar.
        let staging = row.staging_name.clone();
        if access
            .run(move |root| root.staging_len(&staging))
            .await?
            .is_none()
        {
            complete_interrupted(state, &row).await?;
            let row = owned(state, principal, id).await?;
            return Ok(row.into());
        }
    }
    let row = publish(state, &access, &row, row.state, policy).await?;
    match (row.state, row.conflict) {
        (UploadState::Completed, _) => Ok(row.into()),
        (UploadState::Conflict, Some(reason)) => Err(AppError::conflict(reason.message())),
        _ => Err(AppError::conflict(
            "La subida cambió de estado; consulta su estado.",
        )),
    }
}

// --- Plan de subida -------------------------------------------------------------------

/// Archivo que el cliente quiere subir.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlanFile {
    pub path: String,
    pub size: u64,
}

/// Situación de un archivo antes de transferirlo.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PlanStatus {
    Ok,
    /// Existe un archivo regular con ese nombre (reemplazar o renombrar).
    Exists,
    /// El destino es una carpeta o un symlink, o un padre no es una carpeta real.
    Blocked,
    Excluded,
    Invalid,
    /// Hay otra subida activa hacia el mismo destino.
    InProgress,
}

impl PlanStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Ok => "ok",
            Self::Exists => "exists",
            Self::Blocked => "blocked",
            Self::Excluded => "excluded",
            Self::Invalid => "invalid",
            Self::InProgress => "in_progress",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlannedFile {
    pub path: String,
    pub status: PlanStatus,
    /// El que ya está ahí; solo con `Exists`.
    pub existing: Option<TargetFile>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Plan {
    /// En el orden de la petición.
    pub files: Vec<PlannedFile>,
    /// Suma de los tamaños de las entradas `ok` y `exists`.
    pub total_size: u64,
    pub free_space: Option<u64>,
}

/// `POST /shares/{id}/upload-plan`: clasifica cada archivo antes de transferir.
pub async fn plan(
    state: &AppState,
    principal: &Principal,
    share_id: &str,
    files: Vec<PlanFile>,
) -> AppResult<Plan> {
    let access = access(state, principal, share_id, Capability::Modify).await?;
    if files.len() > MAX_PLAN_FILES {
        return Err(AppError::invalid(
            "El plan admite como mucho 10000 archivos.",
        ));
    }
    let active = uploads_db::active_targets(&state.db, share_id).await?;
    let mut statuses = Vec::with_capacity(files.len());
    let mut to_check = Vec::new();
    for (index, file) in files.iter().enumerate() {
        statuses.push(match target_path(&file.path) {
            Err(PathRejection::Excluded) => Some((PlanStatus::Excluded, None)),
            Err(PathRejection::Invalid | PathRejection::System) => {
                Some((PlanStatus::Invalid, None))
            }
            Ok(path) if active.contains(&path.to_string()) => Some((PlanStatus::InProgress, None)),
            Ok(path) => {
                to_check.push((index, path));
                None
            }
        });
    }
    let checked = access
        .run(move |root| {
            Ok(to_check
                .into_iter()
                .map(|(index, path)| {
                    let status = match root.plan_target(&path) {
                        Ok(TargetState::Free) => (PlanStatus::Ok, None),
                        Ok(TargetState::File(file)) => (PlanStatus::Exists, Some(file)),
                        Ok(TargetState::Blocked) => (PlanStatus::Blocked, None),
                        Err(error) => {
                            tracing::debug!(?error, "destino no accesible en el plan");
                            (PlanStatus::Blocked, None)
                        }
                    };
                    (index, status)
                })
                .collect::<Vec<_>>())
        })
        .await?;
    for (index, status) in checked {
        statuses[index] = Some(status);
    }
    let mut total_size = 0u64;
    let files = files
        .into_iter()
        .zip(statuses)
        .map(|(file, status)| {
            let (status, existing) = status.unwrap_or((PlanStatus::Blocked, None));
            if matches!(status, PlanStatus::Ok | PlanStatus::Exists) {
                total_size = total_size.saturating_add(file.size);
            }
            PlannedFile {
                path: file.path,
                status,
                existing,
            }
        })
        .collect();
    Ok(Plan {
        files,
        total_size,
        free_space: free_space(&access).await?,
    })
}

// --- Mantenimiento (24 h) -------------------------------------------------------------

/// Resultado de la limpieza periódica.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct CleanupOutcome {
    /// Subidas caducadas borradas (staging y registro).
    pub expired: u64,
    /// Restos sin registro borrados de `.discodrilo/uploads`.
    pub leftovers: u64,
    pub failed: u64,
}

/// Borra las subidas sin actividad válida en 24 h (staging y registro; las
/// completadas solo su registro) y los restos sin registro con más de 24 h
/// (ADR 0026 §8). En los shares de solo lectura no se toca nada; en los que ya no
/// están montados solo se borran las filas caducadas.
pub async fn cleanup(state: &AppState) -> CleanupOutcome {
    let now = state.clock.now();
    let now_stamp = db::timestamp(now);
    let mut outcome = CleanupOutcome::default();
    let expired = match uploads_db::expired(&state.db, &now_stamp).await {
        Ok(rows) => rows,
        Err(error) => {
            tracing::warn!(%error, "no se pudieron leer las subidas caducadas");
            Vec::new()
        }
    };
    for row in expired {
        let result = if row.state == UploadState::Completed {
            uploads_db::delete(&state.db, &row.id)
                .await
                .map_err(AppError::from)
                .map(|()| true)
        } else {
            expire(state, &row, &now_stamp).await
        };
        match result {
            Ok(true) => outcome.expired += 1,
            Ok(false) => {}
            Err(error) => {
                tracing::warn!(?error, upload = %row.id, "no se pudo borrar una subida caducada");
                outcome.failed += 1;
            }
        }
    }
    let cutoff = SystemTime::from(now - Duration::hours(RETENTION_HOURS));
    for (share, root) in state.shares.current().maintained() {
        match remove_leftovers(&state.db, &root, &share.id, cutoff).await {
            Ok((removed, failed)) => {
                outcome.leftovers += removed;
                outcome.failed += failed;
            }
            Err(error) => {
                tracing::warn!(?error, share = %share.name, "no se pudieron revisar los restos de subidas");
            }
        }
    }
    outcome
}

/// Borra una subida caducada no completada. `Ok(false)` si se omite (share de solo
/// lectura, una petición la está usando o se reanudó durante la pasada). Si el
/// share ya no está montado, solo se borra la fila: su staging, si vuelve, es un
/// resto sin registro que se borra a las 24 h.
async fn expire(state: &AppState, row: &UploadRow, now: &str) -> AppResult<bool> {
    let mounted = state
        .shares
        .current()
        .known(&row.share_id)
        .is_some_and(|share| share.available);
    let root = match writable_root(state, &row.share_id) {
        Ok(root) => Some(root),
        Err(_) if !mounted => None,
        Err(_) => return Ok(false),
    };
    let Some(_guard) = state.upload_locks.try_lock(&row.id) else {
        return Ok(false);
    };
    // Releer con el candado: una petición pudo renovar la caducidad tras la lista.
    let Some(row) = uploads_db::get(&state.db, &row.id).await? else {
        return Ok(false);
    };
    if row.expires_at.as_str() > now || row.state == UploadState::Completed {
        return Ok(false);
    }
    match root {
        Some(root) => discard(state, &root, &row, Some(UploadResult::Abandoned)).await?,
        None => {
            forget(state, &row, UploadResult::Abandoned).await?;
            tracing::info!(upload = %row.id, "subida caducada de un share ausente olvidada");
        }
    }
    Ok(true)
}

async fn remove_leftovers(
    db: &Db,
    root: &Arc<ShareRoot>,
    share_id: &str,
    cutoff: SystemTime,
) -> AppResult<(u64, u64)> {
    let known = uploads_db::staging_names(db, share_id).await?;
    let entries = blocking(root, |root| root.staging_entries()).await?;
    let (mut removed, mut failed) = (0, 0);
    for (name, modified) in entries {
        // Sin fecha conocida no se puede saber si es reciente: no se toca.
        if known.contains(&name) || modified.is_none_or(|m| m > cutoff) {
            continue;
        }
        match blocking(root, move |root| root.remove_staging(&name)).await {
            Ok(()) => removed += 1,
            Err(error) => {
                tracing::warn!(?error, share_id, "no se pudo borrar un resto de subida");
                failed += 1;
            }
        }
    }
    if removed > 0 {
        tracing::info!(removed, share_id, "restos de subidas sin registro borrados");
    }
    Ok((removed, failed))
}

// --- Conciliación al arrancar ---------------------------------------------------------

/// Completa o deshace lo que quedó a medias (ADR 0026 §9):
/// - `receiving`: el staging se recorta al offset confirmado; si es más corto, se baja
///   el offset; si no existe, se borra la fila.
/// - `committing`: sin staging, la publicación ya se hizo → `completed`; con staging,
///   vuelve a `receiving` completa (espera `finish`).
/// - `conflict`: sin staging se borra la fila (no se puede publicar).
/// - `terminating`: se termina el borrado.
///
/// Se omiten los shares no montados y los de solo lectura. Si hay subidas pendientes
/// y no existe la carpeta de staging (probable disco sin montar), no se toca nada.
pub async fn reconcile(state: &AppState) {
    for (share, root) in state.shares.current().maintained() {
        if let Err(error) = reconcile_share(state, &root, &share.id).await {
            tracing::warn!(?error, share = %share.name, "no se pudieron conciliar las subidas");
        }
    }
}

async fn reconcile_share(state: &AppState, root: &Arc<ShareRoot>, share_id: &str) -> AppResult<()> {
    let pending: Vec<UploadRow> = uploads_db::for_share(&state.db, share_id)
        .await?
        .into_iter()
        .filter(|row| row.state != UploadState::Completed)
        .collect();
    if pending.is_empty() {
        return Ok(());
    }
    if !blocking(root, |root| root.uploads_dir_exists()).await? {
        tracing::warn!(
            share_id,
            "subidas pendientes sin carpeta de staging; ¿disco sin montar? no se concilia"
        );
        return Ok(());
    }
    for row in pending {
        if let Err(error) = reconcile_upload(state, root, &row).await {
            tracing::warn!(?error, upload = %row.id, state = row.state.as_str(), "subida sin conciliar");
        }
    }
    Ok(())
}

/// `committing` sin staging: el `rename` se hizo → `completed`. Con «renombrar» no
/// se sabe qué nombre se eligió.
async fn complete_interrupted(state: &AppState, row: &UploadRow) -> AppResult<()> {
    let final_path = (row.policy != Policy::Rename).then_some(row.target_path.as_str());
    let now = state.clock.now();
    uploads_db::complete(
        &state.db,
        &row.id,
        final_path,
        &db::timestamp(now),
        &expiry(now),
    )
    .await?;
    tracing::info!(upload = %row.id, "publicación interrumpida completada");
    Ok(())
}

async fn reconcile_upload(
    state: &AppState,
    root: &Arc<ShareRoot>,
    row: &UploadRow,
) -> AppResult<()> {
    let db = &state.db;
    let staging = row.staging_name.clone();
    let len = blocking(root, move |root| root.staging_len(&staging)).await?;
    match (row.state, len) {
        (UploadState::Completed, _) => {}
        (UploadState::Terminating, _) => {
            // No consta quién empezó el borrado: si no había caducado, fue su creador.
            let expired = row.expires_at <= db::timestamp(state.clock.now());
            let result = if expired {
                UploadResult::Abandoned
            } else {
                UploadResult::Cancelled
            };
            discard(state, root, row, Some(result)).await?;
            tracing::info!(upload = %row.id, "borrado de subida completado");
        }
        (UploadState::Receiving | UploadState::Conflict, None) => {
            forget(state, row, UploadResult::Abandoned).await?;
            tracing::warn!(upload = %row.id, "subida sin staging eliminada");
        }
        (UploadState::Committing, None) => complete_interrupted(state, row).await?,
        (UploadState::Receiving | UploadState::Committing | UploadState::Conflict, Some(len)) => {
            if len < row.offset {
                uploads_db::set_offset(db, &row.id, len).await?;
                tracing::warn!(upload = %row.id, len, "staging más corto que el offset; se reanuda desde ahí");
            } else if len > row.offset {
                let (staging, offset) = (row.staging_name.clone(), row.offset);
                blocking(root, move |root| root.truncate_staging(&staging, offset)).await?;
            }
            // Un conflicto completo sigue esperando `finish`; lo demás vuelve a
            // `receiving` (completo, también espera `finish`).
            let next = if row.state == UploadState::Conflict && len >= row.offset {
                UploadState::Conflict
            } else {
                UploadState::Receiving
            };
            if next != row.state {
                uploads_db::set_state(db, &row.id, next).await?;
                tracing::info!(upload = %row.id, state = next.as_str(), "subida conciliada");
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::engine::general_purpose::STANDARD;

    fn stream(
        chunks: Vec<Result<&'static [u8], &'static str>>,
    ) -> impl Stream<Item = Result<Bytes, &'static str>> + Unpin {
        futures_util::stream::iter(chunks.into_iter().map(|c| c.map(Bytes::from_static)))
    }

    #[tokio::test]
    async fn drain_reads_the_rest_of_the_body_up_to_the_limit() {
        // Lo que falta cabe en el límite: se lee hasta el final.
        let mut body = stream(vec![Ok(b"abc"), Ok(b"de")]);
        assert!(drain(&mut body, 5).await);
        assert!(body.next().await.is_none());
        // Un cuerpo ya terminado.
        assert!(drain(&mut stream(vec![]), 0).await);
        // Más de lo declarado: se detiene sin leer el resto.
        let mut body = stream(vec![Ok(b"abc"), Ok(b"def"), Ok(b"g")]);
        assert!(!drain(&mut body, 4).await);
        assert_eq!(body.next().await, Some(Ok(Bytes::from_static(b"g"))));
        // Cuerpo cortado.
        assert!(!drain(&mut stream(vec![Ok(b"a"), Err("cortado")]), 10).await);
    }

    fn b64(value: &str) -> String {
        STANDARD.encode(value)
    }

    #[test]
    fn metadata_requires_share_path_and_policy() {
        let raw = format!(
            "share_id {},path {},policy {},filename {}",
            b64("s1"),
            b64("Fotos/a b.jpg"),
            b64("rename"),
            b64("a b.jpg")
        );
        assert_eq!(
            parse_metadata(Some(&raw)).expect("válida"),
            Metadata {
                share_id: "s1".into(),
                path: "Fotos/a b.jpg".into(),
                policy: Policy::Rename,
            }
        );
        // Sin relleno, claves desconocidas y claves sin valor se admiten.
        let raw = format!(
            "share_id {}, path {}, policy {}, filetype, otra {}",
            STANDARD.encode("s1").trim_end_matches('='),
            b64("a.txt"),
            b64("fail"),
            b64("x")
        );
        assert_eq!(
            parse_metadata(Some(&raw)).expect("válida").policy,
            Policy::Fail
        );

        for bad in [
            String::new(),
            format!("path {},policy {}", b64("a"), b64("fail")),
            format!("share_id {},policy {}", b64("s"), b64("fail")),
            format!("share_id {},path {}", b64("s"), b64("a")),
            format!(
                "share_id {},path {},policy {}",
                b64("s"),
                b64("a"),
                b64("skip")
            ),
            format!(
                "share_id {},path {},policy {}",
                b64("s"),
                b64("a"),
                b64("FAIL")
            ),
            format!("share_id {},path %%%,policy {}", b64("s"), b64("fail")),
            format!(
                "share_id {},share_id {},path {},policy {}",
                b64("s"),
                b64("t"),
                b64("a"),
                b64("fail")
            ),
            format!("share_id,path {},policy {}", b64("a"), b64("fail")),
            format!(
                "share_id {},path {},policy {},,",
                b64("s"),
                b64("a"),
                b64("fail")
            ),
        ] {
            assert!(parse_metadata(Some(&bad)).is_err(), "{bad:?}");
        }
        assert!(parse_metadata(None).is_err());
        // Bytes que no son UTF-8.
        let raw = format!(
            "share_id {},path {},policy {}",
            b64("s"),
            STANDARD.encode([0xff, 0xfe]),
            b64("fail")
        );
        assert!(parse_metadata(Some(&raw)).is_err());
    }

    #[test]
    fn sizes_are_plain_non_negative_integers() {
        assert_eq!(parse_size(Some("0"), "Upload-Length").expect("cero"), 0);
        assert_eq!(parse_size(Some(" 42 "), "Upload-Length").expect("n"), 42);
        assert_eq!(
            parse_size(Some(&i64::MAX.to_string()), "Upload-Length").expect("máximo"),
            i64::MAX as u64
        );
        for bad in [
            "",
            "-1",
            "+1",
            "1.5",
            "1e3",
            "abc",
            "18446744073709551615",
            "9223372036854775808",
        ] {
            assert!(parse_size(Some(bad), "Upload-Length").is_err(), "{bad:?}");
        }
        assert!(parse_size(None, "Upload-Offset").is_err());
    }

    #[test]
    fn excluded_names_ignore_case() {
        for name in [
            ".DS_Store",
            ".ds_store",
            "Thumbs.db",
            "THUMBS.DB",
            "desktop.ini",
            "Desktop.INI",
            "._foto.jpg",
            "._",
        ] {
            assert!(is_excluded_name(name), "{name}");
        }
        for name in [
            "foto.jpg",
            "Thumbs.db.txt",
            "mi desktop.ini",
            "_foto",
            ".oculto",
        ] {
            assert!(!is_excluded_name(name), "{name}");
        }
    }

    #[test]
    fn target_paths_are_validated_per_component() {
        assert_eq!(
            target_path("Fotos/2024/a b.jpg")
                .expect("válida")
                .to_string(),
            "Fotos/2024/a b.jpg"
        );
        for excluded in [".DS_Store", "Fotos/Thumbs.db", "._x/a.jpg", "a/DESKTOP.INI"] {
            assert_eq!(
                target_path(excluded),
                Err(PathRejection::Excluded),
                "{excluded}"
            );
        }
        assert_eq!(
            target_path("$recycle.bin/a.txt"),
            Err(PathRejection::System)
        );
        assert!(target_path("copia/$RECYCLE.BIN/a.txt").is_ok());
        for invalid in [
            "",
            "/abs.txt",
            "../a.txt",
            "a/../b.txt",
            "a//b.txt",
            "a/",
            ".oculto/a.txt",
            "a/.env",
            r"a\b.txt",
            r"..\..\x",
            "a/   /b.txt",
            "a\0b",
            &"x".repeat(256),
        ] {
            assert_eq!(
                target_path(invalid),
                Err(PathRejection::Invalid),
                "{invalid:?}"
            );
        }
    }

    #[test]
    fn names_round_trip() {
        for state in [
            UploadState::Receiving,
            UploadState::Committing,
            UploadState::Conflict,
            UploadState::Terminating,
            UploadState::Completed,
        ] {
            assert_eq!(UploadState::parse(state.as_str()), Some(state));
        }
        for policy in [Policy::Fail, Policy::Replace, Policy::Rename] {
            assert_eq!(Policy::parse(policy.as_str()), Some(policy));
        }
        assert_eq!(Policy::parse("skip"), None);
        for reason in [
            ConflictReason::Exists,
            ConflictReason::IsDirectory,
            ConflictReason::ParentOccupied,
            ConflictReason::NameTooLong,
        ] {
            assert_eq!(ConflictReason::parse(reason.as_str()), Some(reason));
        }
    }

    #[tokio::test]
    async fn locks_are_exclusive_and_released_on_drop() {
        let locks = Arc::new(Locks::default());
        let guard = locks.try_lock("a").expect("libre");
        assert!(locks.try_lock("a").is_none());
        assert!(locks.try_lock("b").is_some());
        assert!(locks
            .lock_within("a", StdDuration::from_millis(20))
            .await
            .is_none());
        let waiter = {
            let locks = locks.clone();
            tokio::spawn(async move {
                locks
                    .lock_within("a", StdDuration::from_secs(5))
                    .await
                    .is_some()
            })
        };
        tokio::task::yield_now().await;
        drop(guard);
        assert!(waiter.await.expect("tarea"));
        assert!(locks.try_lock("a").is_some(), "liberado al soltar");
    }
}
