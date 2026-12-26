//! Tabla `trash_entries` (RF-8, ADR 0025). Cada operación anota su estado antes de
//! tocar el disco (`deleting`, `restoring`, `purging`) y la conciliación al arrancar
//! completa o deshace lo que quedó a medias. Las transiciones son condicionales
//! (`WHERE state = …`) para que dos peticiones no actúen sobre la misma entrada.

use std::collections::HashMap;

use serde_json::json;
use sqlx::Row;

use super::Db;
use crate::trash::{EntryType, TrashState};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrashRow {
    pub id: String,
    pub share_id: String,
    pub original_path: String,
    pub stored_name: String,
    pub entry_type: EntryType,
    pub deleted_by: Option<String>,
    pub deleted_by_label: String,
    pub deleted_at: String,
    pub purge_after: String,
    pub state: TrashState,
    pub restore_path: Option<String>,
}

const COLUMNS: &str = "id, share_id, original_path, stored_name, entry_type, deleted_by, \
     deleted_by_label, deleted_at, purge_after, state, restore_path";

fn row_to_entry(row: &sqlx::sqlite::SqliteRow) -> Result<TrashRow, sqlx::Error> {
    let entry_type: String = row.try_get("entry_type")?;
    let state: String = row.try_get("state")?;
    Ok(TrashRow {
        id: row.try_get("id")?,
        share_id: row.try_get("share_id")?,
        original_path: row.try_get("original_path")?,
        stored_name: row.try_get("stored_name")?,
        entry_type: EntryType::parse(&entry_type)
            .ok_or_else(|| sqlx::Error::Decode("tipo de entrada desconocido".into()))?,
        deleted_by: row.try_get("deleted_by")?,
        deleted_by_label: row.try_get("deleted_by_label")?,
        deleted_at: row.try_get("deleted_at")?,
        purge_after: row.try_get("purge_after")?,
        state: TrashState::parse(&state)
            .ok_or_else(|| sqlx::Error::Decode("estado de papelera desconocido".into()))?,
        restore_path: row.try_get("restore_path")?,
    })
}

/// Inserta una entrada con el estado que traiga (el dominio usa `deleting`).
pub async fn insert(db: &Db, entry: &TrashRow) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO trash_entries (id, share_id, original_path, stored_name, entry_type,
             deleted_by, deleted_by_label, deleted_at, purge_after, state, restore_path)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&entry.id)
    .bind(&entry.share_id)
    .bind(&entry.original_path)
    .bind(&entry.stored_name)
    .bind(entry.entry_type.as_str())
    .bind(&entry.deleted_by)
    .bind(&entry.deleted_by_label)
    .bind(&entry.deleted_at)
    .bind(&entry.purge_after)
    .bind(entry.state.as_str())
    .bind(&entry.restore_path)
    .execute(db.pool())
    .await?;
    Ok(())
}

pub async fn get(db: &Db, id: &str) -> Result<Option<TrashRow>, sqlx::Error> {
    sqlx::query(&format!("SELECT {COLUMNS} FROM trash_entries WHERE id = ?"))
        .bind(id)
        .fetch_optional(db.pool())
        .await?
        .as_ref()
        .map(row_to_entry)
        .transpose()
}

/// Cambia el estado solo si sigue en `from`. Devuelve si cambió.
pub async fn transition(
    db: &Db,
    id: &str,
    from: TrashState,
    to: TrashState,
) -> Result<bool, sqlx::Error> {
    let done = sqlx::query("UPDATE trash_entries SET state = ? WHERE id = ? AND state = ?")
        .bind(to.as_str())
        .bind(id)
        .bind(from.as_str())
        .execute(db.pool())
        .await?;
    Ok(done.rows_affected() == 1)
}

/// `trashed` → `restoring` de una entrada del share, anotando el destino. `None` si
/// no existe, es de otro share o no está en la papelera.
pub async fn begin_restore(
    db: &Db,
    share_id: &str,
    id: &str,
    restore_path: &str,
) -> Result<Option<TrashRow>, sqlx::Error> {
    sqlx::query(&format!(
        "UPDATE trash_entries SET state = 'restoring', restore_path = ?
         WHERE id = ? AND share_id = ? AND state = 'trashed'
         RETURNING {COLUMNS}"
    ))
    .bind(restore_path)
    .bind(id)
    .bind(share_id)
    .fetch_optional(db.pool())
    .await?
    .as_ref()
    .map(row_to_entry)
    .transpose()
}

/// `trashed` → `purging` de una entrada del share. `None` si no existe, es de otro
/// share o no está en la papelera.
pub async fn begin_purge(
    db: &Db,
    share_id: &str,
    id: &str,
) -> Result<Option<TrashRow>, sqlx::Error> {
    sqlx::query(&format!(
        "UPDATE trash_entries SET state = 'purging'
         WHERE id = ? AND share_id = ? AND state = 'trashed'
         RETURNING {COLUMNS}"
    ))
    .bind(id)
    .bind(share_id)
    .fetch_optional(db.pool())
    .await?
    .as_ref()
    .map(row_to_entry)
    .transpose()
}

/// Deshace una restauración fallida: vuelve a `trashed` y olvida el destino.
pub async fn cancel_restore(db: &Db, id: &str) -> Result<bool, sqlx::Error> {
    let done = sqlx::query(
        "UPDATE trash_entries SET state = 'trashed', restore_path = NULL
         WHERE id = ? AND state = 'restoring'",
    )
    .bind(id)
    .execute(db.pool())
    .await?;
    Ok(done.rows_affected() == 1)
}

pub async fn delete(db: &Db, id: &str) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM trash_entries WHERE id = ?")
        .bind(id)
        .execute(db.pool())
        .await?;
    Ok(())
}

/// Posición de paginación: la última entrada devuelta.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Position {
    pub deleted_at: String,
    pub id: String,
}

/// Entradas `trashed` de esos shares, de la más reciente a la más antigua (y por id
/// a igualdad), a partir de `after` (excluida).
pub async fn list_trashed(
    db: &Db,
    share_ids: &[String],
    after: Option<&Position>,
    limit: u32,
) -> Result<Vec<TrashRow>, sqlx::Error> {
    let (deleted_at, id) = match after {
        Some(p) => (Some(p.deleted_at.as_str()), Some(p.id.as_str())),
        None => (None, None),
    };
    sqlx::query(&format!(
        "SELECT {COLUMNS} FROM trash_entries
         WHERE share_id IN (SELECT value FROM json_each(?1)) AND state = 'trashed'
           AND (?2 IS NULL OR deleted_at < ?2 OR (deleted_at = ?2 AND id < ?3))
         ORDER BY deleted_at DESC, id DESC
         LIMIT ?4"
    ))
    .bind(json!(share_ids).to_string())
    .bind(deleted_at)
    .bind(id)
    .bind(i64::from(limit))
    .fetch_all(db.pool())
    .await?
    .iter()
    .map(row_to_entry)
    .collect()
}

/// Número de entradas `trashed` por share; los que no tienen ninguna no salen.
pub async fn count_trashed(
    db: &Db,
    share_ids: &[String],
) -> Result<HashMap<String, i64>, sqlx::Error> {
    sqlx::query(
        "SELECT share_id, COUNT(*) AS total FROM trash_entries
         WHERE share_id IN (SELECT value FROM json_each(?)) AND state = 'trashed'
         GROUP BY share_id",
    )
    .bind(json!(share_ids).to_string())
    .fetch_all(db.pool())
    .await?
    .iter()
    .map(|row| Ok((row.try_get("share_id")?, row.try_get("total")?)))
    .collect()
}

/// Ids de todas las entradas `trashed` del share (vaciar la papelera).
pub async fn trashed_ids(db: &Db, share_id: &str) -> Result<Vec<String>, sqlx::Error> {
    sqlx::query("SELECT id FROM trash_entries WHERE share_id = ? AND state = 'trashed'")
        .bind(share_id)
        .fetch_all(db.pool())
        .await?
        .iter()
        .map(|row| row.try_get("id"))
        .collect()
}

/// Ids de las entradas `trashed` del share cuyo plazo venció (`purge_after <= now`).
pub async fn expired_ids(db: &Db, share_id: &str, now: &str) -> Result<Vec<String>, sqlx::Error> {
    sqlx::query(
        "SELECT id FROM trash_entries
         WHERE share_id = ? AND state = 'trashed' AND purge_after <= ?",
    )
    .bind(share_id)
    .bind(now)
    .fetch_all(db.pool())
    .await?
    .iter()
    .map(|row| row.try_get("id"))
    .collect()
}

/// Entradas del share en un estado intermedio (conciliación al arrancar).
pub async fn pending(db: &Db, share_id: &str) -> Result<Vec<TrashRow>, sqlx::Error> {
    sqlx::query(&format!(
        "SELECT {COLUMNS} FROM trash_entries
         WHERE share_id = ? AND state IN ('deleting', 'restoring', 'purging')"
    ))
    .bind(share_id)
    .fetch_all(db.pool())
    .await?
    .iter()
    .map(row_to_entry)
    .collect()
}

/// Nombres internos registrados en el share (para detectar huérfanos).
pub async fn stored_names(db: &Db, share_id: &str) -> Result<Vec<String>, sqlx::Error> {
    sqlx::query("SELECT stored_name FROM trash_entries WHERE share_id = ?")
        .bind(share_id)
        .fetch_all(db.pool())
        .await?
        .iter()
        .map(|row| row.try_get("stored_name"))
        .collect()
}

/// Todas las entradas del share, en cualquier estado (pruebas y diagnóstico).
pub async fn all_for_share(db: &Db, share_id: &str) -> Result<Vec<TrashRow>, sqlx::Error> {
    sqlx::query(&format!(
        "SELECT {COLUMNS} FROM trash_entries WHERE share_id = ? ORDER BY deleted_at, id"
    ))
    .bind(share_id)
    .fetch_all(db.pool())
    .await?
    .iter()
    .map(row_to_entry)
    .collect()
}
