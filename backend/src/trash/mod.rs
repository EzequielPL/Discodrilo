//! Papelera en `<share>/.discodrilo/trash`: borrar, restaurar, purga a 30 días y
//! borrado definitivo solo admin (RF-8, ADR 0008, ADR 0025).
//!
//! SQLite y el disco no comparten transacción (skill backend-dominio): cada
//! operación anota su estado en `trash_entries` antes de tocar el disco
//! (`deleting`, `restoring`, `purging`) y lo cierra después. Si el disco falla, se
//! deshace la anotación y se devuelve el error; si el proceso se corta, la
//! conciliación al arrancar ([`reconcile`]) completa o deshace lo pendiente. Nunca
//! se pierde un archivo en silencio.

use base64::Engine;
use time::{Duration, OffsetDateTime};

use crate::auth::Principal;
use crate::db::trash::{self as trash_db, Position, TrashRow};
use crate::db::{self, Db};
use crate::error::{AppError, AppResult};
use crate::filesystem::{EntryKind, FsError, PathError, SharePath, ShareRoot};
use crate::permissions::{check, Capability, Level};
use crate::shares::manage::{item_path, validate_batch, ItemOutcome};
use crate::shares::{access, accessible_ids, ShareAccess};
use crate::AppState;

/// Días que un elemento pasa en la papelera antes de la purga automática (RF-8).
pub const RETENTION_DAYS: i64 = 30;
pub const DEFAULT_LIMIT: u32 = 200;
pub const MAX_LIMIT: u32 = 500;

/// Estado de una entrada de la papelera.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrashState {
    /// Anotada; el elemento puede no haber llegado aún a la papelera.
    Deleting,
    Trashed,
    /// Restaurándose; el elemento puede estar ya en su destino.
    Restoring,
    /// Borrándose definitivamente.
    Purging,
}

impl TrashState {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Deleting => "deleting",
            Self::Trashed => "trashed",
            Self::Restoring => "restoring",
            Self::Purging => "purging",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "deleting" => Some(Self::Deleting),
            "trashed" => Some(Self::Trashed),
            "restoring" => Some(Self::Restoring),
            "purging" => Some(Self::Purging),
            _ => None,
        }
    }
}

/// Tipo del elemento borrado, leído sin seguir el enlace.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EntryType {
    File,
    Dir,
    Symlink,
}

impl EntryType {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::File => "file",
            Self::Dir => "dir",
            Self::Symlink => "symlink",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "file" => Some(Self::File),
            "dir" => Some(Self::Dir),
            "symlink" => Some(Self::Symlink),
            _ => None,
        }
    }
}

/// Entrada visible de la papelera.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrashEntry {
    pub id: String,
    pub share_id: String,
    /// Último componente de la ruta original.
    pub name: String,
    pub original_path: String,
    pub kind: EntryType,
    /// Nombre de quien lo borró (se conserva aunque se borre el usuario).
    pub deleted_by: String,
    pub deleted_at: String,
    pub purge_after: String,
    /// Días completos o empezados hasta la purga automática; nunca negativo.
    pub days_left: i64,
}

/// Página del listado de la papelera.
#[derive(Debug, Clone)]
pub struct TrashPage {
    pub entries: Vec<TrashEntry>,
    pub next_cursor: Option<String>,
}

/// Elementos en la papelera de un share.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrashCount {
    pub share_id: String,
    pub count: i64,
}

/// Resultado de una restauración.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Restored {
    pub path: SharePath,
    /// El nombre final difiere del original (`nombre (restaurado)`).
    pub renamed: bool,
}

/// Resultado de vaciar la papelera.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct EmptyOutcome {
    pub purged: u64,
    pub failed: u64,
}

// --- Borrar a la papelera -----------------------------------------------------------

/// Envía varios elementos a la papelera. Devuelve el id de la entrada de cada uno.
pub async fn delete(
    state: &AppState,
    principal: &Principal,
    share_id: &str,
    paths: &[String],
) -> AppResult<Vec<ItemOutcome<String>>> {
    let access = access(state, principal, share_id, Capability::Modify).await?;
    validate_batch(paths)?;
    let mut outcomes = Vec::with_capacity(paths.len());
    for raw in paths {
        let result = match item_path(raw) {
            Ok(path) => delete_one(state, principal, &access, path).await,
            Err(error) => Err(error),
        };
        outcomes.push(ItemOutcome {
            path: raw.clone(),
            result,
        });
    }
    Ok(outcomes)
}

async fn delete_one(
    state: &AppState,
    principal: &Principal,
    access: &ShareAccess,
    path: SharePath,
) -> AppResult<String> {
    let probe = path.clone();
    let (entry_type, real_path) = access
        .run(move |root| {
            let entry = root.describe(&probe)?;
            let kind = if entry.symlink {
                EntryType::Symlink
            } else if entry.kind == EntryKind::Dir {
                EntryType::Dir
            } else {
                EntryType::File
            };
            // Se guarda la ruta real: si se borró a través de un symlink interno,
            // la restauración no tiene que atravesarlo (ADR 0008).
            Ok((kind, root.real_path(&probe)?))
        })
        .await?;
    let now = state.clock.now();
    let row = TrashRow {
        id: db::new_id(),
        share_id: access.share.id.clone(),
        original_path: real_path.to_string(),
        stored_name: db::new_id(),
        entry_type,
        deleted_by: Some(principal.user_id.clone()),
        deleted_by_label: principal.username.clone(),
        deleted_at: db::timestamp(now),
        purge_after: db::timestamp(now + Duration::days(RETENTION_DAYS)),
        state: TrashState::Deleting,
        restore_path: None,
    };
    // 1. Anotar antes de tocar el disco.
    trash_db::insert(&state.db, &row).await?;
    // 2. Mover a la papelera. Si falla, el original sigue en su sitio: se borra la
    //    anotación y se devuelve el error.
    let stored = row.stored_name.clone();
    if let Err(error) = access
        .run(move |root| root.move_to_trash(&path, &stored))
        .await
    {
        if let Err(db_error) = trash_db::delete(&state.db, &row.id).await {
            // La conciliación al arrancar la eliminará (no está en la papelera).
            tracing::warn!(%db_error, entry = %row.id, "no se pudo deshacer la anotación");
        }
        return Err(error);
    }
    // 3. Cerrar. Si falla, la conciliación la pasará a `trashed`.
    trash_db::transition(
        &state.db,
        &row.id,
        TrashState::Deleting,
        TrashState::Trashed,
    )
    .await?;
    Ok(row.id)
}

// --- Listar -------------------------------------------------------------------------

/// Valida `limit` y `cursor` recibidos como texto (REST y, en el futuro, MCP).
pub fn parse_page(limit: Option<&str>, cursor: Option<&str>) -> AppResult<(u32, Option<Position>)> {
    let limit = match limit {
        None => DEFAULT_LIMIT,
        Some(raw) => raw
            .parse::<u32>()
            .ok()
            .filter(|n| (1..=MAX_LIMIT).contains(n))
            .ok_or_else(|| AppError::invalid("El límite debe estar entre 1 y 500."))?,
    };
    let cursor = match cursor.filter(|c| !c.is_empty()) {
        None => None,
        Some(raw) => {
            Some(decode_cursor(raw).ok_or_else(|| AppError::invalid("Cursor no válido."))?)
        }
    };
    Ok((limit, cursor))
}

fn encode_cursor(position: &Position) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD
        .encode(format!("{}|{}", position.deleted_at, position.id))
}

fn decode_cursor(raw: &str) -> Option<Position> {
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(raw)
        .ok()?;
    let text = String::from_utf8(bytes).ok()?;
    let (deleted_at, id) = text.split_once('|')?;
    db::parse_timestamp(deleted_at)?;
    if id.is_empty() {
        return None;
    }
    Some(Position {
        deleted_at: deleted_at.to_owned(),
        id: id.to_owned(),
    })
}

/// Días hasta la purga: redondeo hacia arriba de lo que queda, mínimo 0.
pub fn days_left(purge_after: &str, now: OffsetDateTime) -> i64 {
    let Some(at) = db::parse_timestamp(purge_after) else {
        return 0;
    };
    let remaining = (at - now).whole_seconds();
    if remaining <= 0 {
        return 0;
    }
    let day = Duration::DAY.whole_seconds();
    (remaining + day - 1) / day
}

/// Entradas de la papelera del share, de la más reciente a la más antigua.
/// Requiere `editar` y montaje escribible (o admin).
pub async fn list(
    state: &AppState,
    principal: &Principal,
    share_id: &str,
    limit: u32,
    cursor: Option<Position>,
) -> AppResult<TrashPage> {
    access(state, principal, share_id, Capability::Restore).await?;
    page(state, &[share_id], limit, cursor).await
}

/// Entradas de todas las papeleras que el usuario puede usar, en una sola lista y
/// con el mismo orden, y cuántas hay en cada share (solo los que tienen alguna, en el
/// orden de los shares). Los demás shares no cuentan ni dan error.
pub async fn list_all(
    state: &AppState,
    principal: &Principal,
    limit: u32,
    cursor: Option<Position>,
) -> AppResult<(TrashPage, Vec<TrashCount>)> {
    let share_ids = accessible_ids(state, principal, Capability::Restore).await?;
    let page = page(state, &share_ids, limit, cursor).await?;
    let mut totals = trash_db::count_trashed(&state.db, &share_ids).await?;
    let counts = share_ids
        .into_iter()
        .filter_map(|id| {
            totals
                .remove_entry(id)
                .map(|(share_id, count)| TrashCount { share_id, count })
        })
        .collect();
    Ok((page, counts))
}

/// Página de las entradas de unos shares ya autorizados.
async fn page(
    state: &AppState,
    share_ids: &[&str],
    limit: u32,
    cursor: Option<Position>,
) -> AppResult<TrashPage> {
    let mut rows = trash_db::list_trashed(&state.db, share_ids, cursor.as_ref(), limit + 1).await?;
    let next_cursor = if rows.len() > limit as usize {
        rows.truncate(limit as usize);
        rows.last().map(|last| {
            encode_cursor(&Position {
                deleted_at: last.deleted_at.clone(),
                id: last.id.clone(),
            })
        })
    } else {
        None
    };
    let now = state.clock.now();
    let entries = rows
        .into_iter()
        .map(|row| TrashEntry {
            name: row
                .original_path
                .rsplit('/')
                .next()
                .unwrap_or_default()
                .to_owned(),
            days_left: days_left(&row.purge_after, now),
            id: row.id,
            share_id: row.share_id,
            original_path: row.original_path,
            kind: row.entry_type,
            deleted_by: row.deleted_by_label,
            deleted_at: row.deleted_at,
            purge_after: row.purge_after,
        })
        .collect();
    Ok(TrashPage {
        entries,
        next_cursor,
    })
}

// --- Restaurar ----------------------------------------------------------------------

/// Restaura una entrada a su ruta original (ADR 0008, ADR 0025 §4).
pub async fn restore(
    state: &AppState,
    principal: &Principal,
    share_id: &str,
    entry_id: &str,
) -> AppResult<Restored> {
    let access = access(state, principal, share_id, Capability::Restore).await?;
    // La ruta original se validó al borrar; se vuelve a validar por si acaso.
    let Some(row) = trash_db::get(&state.db, entry_id)
        .await?
        .filter(|row| row.share_id == share_id)
    else {
        return Err(AppError::not_found());
    };
    let original = SharePath::parse(&row.original_path).map_err(|error| match error {
        // Borrado con una versión anterior, que aún lo mostraba: sigue en la papelera.
        PathError::System => PathError::SystemName.into(),
        _ => AppError::not_found(),
    })?;
    let Some(row) =
        trash_db::begin_restore(&state.db, share_id, entry_id, &row.original_path).await?
    else {
        return Err(AppError::not_found());
    };
    let stored = row.stored_name.clone();
    let target = original.clone();
    match access
        .run(move |root| root.restore_from_trash(&stored, &target))
        .await
    {
        Ok(path) => {
            trash_db::delete(&state.db, &row.id).await?;
            Ok(Restored {
                renamed: path != original,
                path,
            })
        }
        Err(error) => {
            // Sigue en la papelera: vuelve a `trashed`. Si esto falla, la
            // conciliación al arrancar lo hará.
            if let Err(db_error) = trash_db::cancel_restore(&state.db, &row.id).await {
                tracing::warn!(%db_error, entry = %row.id, "no se pudo deshacer la restauración");
            }
            Err(error)
        }
    }
}

// --- Purgar -------------------------------------------------------------------------

/// `trashed` → `purging` → borrado → fila eliminada. `Ok(false)` si la entrada no
/// existe, es de otro share o no está en la papelera.
async fn purge_entry(
    db: &Db,
    root: &std::sync::Arc<ShareRoot>,
    share_id: &str,
    id: &str,
) -> AppResult<bool> {
    let Some(row) = trash_db::begin_purge(db, share_id, id).await? else {
        return Ok(false);
    };
    let root = root.clone();
    let stored = row.stored_name.clone();
    let purged = tokio::task::spawn_blocking(move || root.purge_from_trash(&stored))
        .await
        .map_err(AppError::internal)?;
    match purged {
        Ok(()) => {
            trash_db::delete(db, &row.id).await?;
            Ok(true)
        }
        Err(error) => {
            if let Err(db_error) =
                trash_db::transition(db, &row.id, TrashState::Purging, TrashState::Trashed).await
            {
                tracing::warn!(%db_error, entry = %row.id, "no se pudo deshacer la purga");
            }
            Err(error.into())
        }
    }
}

/// Borra definitivamente una entrada de la papelera (solo admin).
pub async fn purge(
    state: &AppState,
    principal: &Principal,
    share_id: &str,
    entry_id: &str,
) -> AppResult<()> {
    let access = access(state, principal, share_id, Capability::Purge).await?;
    if purge_entry(&state.db, &access.root, share_id, entry_id).await? {
        Ok(())
    } else {
        Err(AppError::not_found())
    }
}

/// Vacía la papelera del share (solo admin). Cuenta los purgados y los fallidos.
pub async fn empty(
    state: &AppState,
    principal: &Principal,
    share_id: &str,
) -> AppResult<EmptyOutcome> {
    let access = access(state, principal, share_id, Capability::Purge).await?;
    let mut outcome = EmptyOutcome::default();
    empty_share(&state.db, &access.root, share_id, &mut outcome).await?;
    Ok(outcome)
}

/// Vacía las papeleras de todos los shares montados y escribibles (solo admin): lo
/// mismo que muestra [`list_all`]. Suma los purgados y los fallidos.
pub async fn empty_all(state: &AppState, principal: &Principal) -> AppResult<EmptyOutcome> {
    // Sin esto, quien no es admin recibiría un «0 purgados» en vez de un 403.
    check(principal.role, Level::Edit, false, Capability::Purge)
        .map_err(|_| AppError::forbidden())?;
    let mut outcome = EmptyOutcome::default();
    for share_id in accessible_ids(state, principal, Capability::Purge).await? {
        if let Some(root) = state.shares.root(share_id) {
            empty_share(&state.db, &root, share_id, &mut outcome).await?;
        }
    }
    Ok(outcome)
}

/// Purga las entradas del share y las suma a `outcome`. Un fallo no detiene el resto.
async fn empty_share(
    db: &Db,
    root: &std::sync::Arc<ShareRoot>,
    share_id: &str,
    outcome: &mut EmptyOutcome,
) -> AppResult<()> {
    for id in trash_db::trashed_ids(db, share_id).await? {
        match purge_entry(db, root, share_id, &id).await {
            Ok(true) => outcome.purged += 1,
            // Otra petición la restauró o purgó a la vez.
            Ok(false) => {}
            Err(error) => {
                tracing::warn!(?error, entry = %id, "no se pudo purgar una entrada");
                outcome.failed += 1;
            }
        }
    }
    Ok(())
}

/// Purga automática (RF-8): entradas `trashed` con `purge_after <= ahora` de los
/// shares montados y escribibles. `ro` prevalece también para el mantenimiento.
pub async fn purge_expired(state: &AppState) -> EmptyOutcome {
    let now = db::timestamp(state.clock.now());
    let mut outcome = EmptyOutcome::default();
    for share in state.shares.all() {
        if !share.available || share.read_only {
            continue;
        }
        let Some(root) = state.shares.root(&share.id) else {
            continue;
        };
        let ids = match trash_db::expired_ids(&state.db, &share.id, &now).await {
            Ok(ids) => ids,
            Err(error) => {
                tracing::warn!(%error, share = %share.name, "no se pudo leer la papelera");
                continue;
            }
        };
        for id in ids {
            match purge_entry(&state.db, &root, &share.id, &id).await {
                Ok(true) => outcome.purged += 1,
                Ok(false) => {}
                Err(error) => {
                    tracing::warn!(?error, share = %share.name, entry = %id, "no se pudo purgar");
                    outcome.failed += 1;
                }
            }
        }
    }
    outcome
}

// --- Conciliación al arrancar -------------------------------------------------------

/// Completa o deshace las operaciones que quedaron a medias (ADR 0025):
/// - `deleting`: si el elemento está en la papelera → `trashed`; si no, el original
///   no se movió → se borra la fila.
/// - `restoring`: si sigue en la papelera → `trashed`; si no, ya se restauró → se
///   borra la fila.
/// - `purging`: se vuelve a purgar (idempotente) y se borra la fila.
///
/// Lo que hay en la papelera sin fila (huérfanos) solo se registra en el log (§7).
/// Se omiten los shares no montados y los de solo lectura.
pub async fn reconcile(state: &AppState) {
    for share in state.shares.all() {
        if !share.available || share.read_only {
            continue;
        }
        let Some(root) = state.shares.root(&share.id) else {
            continue;
        };
        if let Err(error) = reconcile_share(&state.db, &root, &share.id).await {
            tracing::warn!(?error, share = %share.name, "no se pudo conciliar la papelera");
        }
    }
}

async fn reconcile_share(
    db: &Db,
    root: &std::sync::Arc<ShareRoot>,
    share_id: &str,
) -> AppResult<()> {
    let pending = trash_db::pending(db, share_id).await?;
    // Con anotaciones pendientes pero sin papelera, lo más probable es que el disco
    // del share no esté montado (punto de montaje vacío): no se cierra nada, para
    // no dejar elementos sin poder restaurar cuando vuelva.
    let has_unfinished = pending
        .iter()
        .any(|row| matches!(row.state, TrashState::Deleting | TrashState::Restoring));
    if has_unfinished && !blocking(root, |root| root.trash_exists()).await? {
        tracing::warn!(
            share_id,
            "anotaciones pendientes sin papelera en disco; ¿disco sin montar? no se concilia"
        );
        return Ok(());
    }
    for row in pending {
        let result = reconcile_entry(db, root, &row).await;
        if let Err(error) = result {
            tracing::warn!(?error, entry = %row.id, state = row.state.as_str(), "entrada sin conciliar");
        }
    }
    let known = trash_db::stored_names(db, share_id).await?;
    let names = blocking(root, |root| root.trash_names()).await?;
    let orphans = names.iter().filter(|name| !known.contains(name)).count();
    if orphans > 0 {
        // ADR 0025 §7: nunca se borran automáticamente.
        tracing::warn!(
            orphans,
            share_id,
            "elementos en la papelera sin registro; no se borran"
        );
    }
    Ok(())
}

async fn reconcile_entry(
    db: &Db,
    root: &std::sync::Arc<ShareRoot>,
    row: &TrashRow,
) -> AppResult<()> {
    match row.state {
        TrashState::Trashed => Ok(()),
        TrashState::Deleting | TrashState::Restoring => {
            let stored = row.stored_name.clone();
            if blocking(root, move |root| root.trash_contains(&stored)).await? {
                if row.state == TrashState::Restoring {
                    trash_db::cancel_restore(db, &row.id).await?;
                } else {
                    trash_db::transition(db, &row.id, row.state, TrashState::Trashed).await?;
                }
                tracing::info!(entry = %row.id, "entrada devuelta a la papelera");
            } else {
                trash_db::delete(db, &row.id).await?;
                tracing::info!(entry = %row.id, "entrada pendiente cerrada");
            }
            Ok(())
        }
        TrashState::Purging => {
            let stored = row.stored_name.clone();
            blocking(root, move |root| root.purge_from_trash(&stored)).await?;
            trash_db::delete(db, &row.id).await?;
            tracing::info!(entry = %row.id, "purga pendiente completada");
            Ok(())
        }
    }
}

async fn blocking<T: Send + 'static>(
    root: &std::sync::Arc<ShareRoot>,
    work: impl FnOnce(&ShareRoot) -> Result<T, FsError> + Send + 'static,
) -> AppResult<T> {
    let root = root.clone();
    tokio::task::spawn_blocking(move || work(&root))
        .await
        .map_err(AppError::internal)?
        .map_err(AppError::from)
}

#[cfg(test)]
mod tests {
    use super::*;
    use time::macros::datetime;

    #[test]
    fn days_left_rounds_up_and_never_goes_negative() {
        let now = datetime!(2026-12-06 12:00 UTC);
        let at = |d: OffsetDateTime| db::timestamp(d);
        assert_eq!(days_left(&at(now + Duration::days(30)), now), 30);
        assert_eq!(days_left(&at(now + Duration::hours(1)), now), 1);
        assert_eq!(
            days_left(&at(now + Duration::days(29) + Duration::seconds(1)), now),
            30
        );
        assert_eq!(days_left(&at(now), now), 0);
        assert_eq!(days_left(&at(now - Duration::days(2)), now), 0);
        assert_eq!(days_left("basura", now), 0);
    }

    #[test]
    fn cursors_round_trip_and_reject_garbage() {
        let position = Position {
            deleted_at: "2026-12-06T12:00:00.000Z".into(),
            id: "abc".into(),
        };
        let raw = encode_cursor(&position);
        assert_eq!(decode_cursor(&raw), Some(position));
        assert_eq!(decode_cursor("%%%"), None);
        let bad = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode("no-es-fecha|x");
        assert_eq!(decode_cursor(&bad), None);
    }

    #[test]
    fn page_parameters_are_validated() {
        assert_eq!(parse_page(None, None).expect("defecto").0, DEFAULT_LIMIT);
        assert_eq!(parse_page(Some("500"), None).expect("máximo").0, 500);
        for bad in ["0", "501", "-1", "x"] {
            assert!(parse_page(Some(bad), None).is_err(), "{bad}");
        }
        assert!(parse_page(None, Some("basura")).is_err());
        assert!(parse_page(None, Some("")).expect("vacío").1.is_none());
    }

    #[test]
    fn names_round_trip() {
        for state in [
            TrashState::Deleting,
            TrashState::Trashed,
            TrashState::Restoring,
            TrashState::Purging,
        ] {
            assert_eq!(TrashState::parse(state.as_str()), Some(state));
        }
        for kind in [EntryType::File, EntryType::Dir, EntryType::Symlink] {
            assert_eq!(EntryType::parse(kind.as_str()), Some(kind));
        }
        assert_eq!(TrashState::parse("x"), None);
    }
}
