//! Tabla `uploads` (RF-5, ADR 0026). Cada subida anota su estado antes de tocar el
//! disco (`committing`, `terminating`) y la conciliación al arrancar completa o
//! deshace lo que quedó a medias. Las transiciones son condicionales
//! (`WHERE state = …`) para que dos peticiones no actúen sobre la misma subida, y
//! un índice único impide dos subidas activas hacia el mismo destino. Al terminar
//! se copia a `upload_history` en la misma transacción.

use std::collections::HashSet;

use sqlx::Row;

use super::{upload_history, Db};
use crate::uploads::history::UploadResult;
use crate::uploads::{ConflictReason, Policy, UploadState};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UploadRow {
    pub id: String,
    pub user_id: String,
    pub share_id: String,
    /// Ruta relativa pedida por el cliente.
    pub target_path: String,
    /// Nombre generado por el servidor en `.discodrilo/uploads`.
    pub staging_name: String,
    pub length: u64,
    /// Bytes confirmados (persistidos con `fsync`).
    pub offset: u64,
    pub policy: Policy,
    pub state: UploadState,
    pub created_at: String,
    pub last_activity_at: String,
    pub expires_at: String,
    /// Ruta con la que quedó publicada.
    pub final_path: Option<String>,
    /// Motivo del último conflicto.
    pub conflict: Option<ConflictReason>,
}

const COLUMNS: &str = "id, user_id, share_id, target_path, staging_name, length, \"offset\", \
     conflict_policy, state, created_at, last_activity_at, expires_at, final_path, conflict_reason";

/// Estados que ocupan el destino (mismo filtro que el índice único).
const ACTIVE: &str = "('receiving', 'committing', 'conflict', 'terminating')";

fn decode(message: &str) -> sqlx::Error {
    sqlx::Error::Decode(message.to_owned().into())
}

fn row_to_upload(row: &sqlx::sqlite::SqliteRow) -> Result<UploadRow, sqlx::Error> {
    let policy: String = row.try_get("conflict_policy")?;
    let state: String = row.try_get("state")?;
    let conflict: Option<String> = row.try_get("conflict_reason")?;
    let length: i64 = row.try_get("length")?;
    let offset: i64 = row.try_get("offset")?;
    Ok(UploadRow {
        id: row.try_get("id")?,
        user_id: row.try_get("user_id")?,
        share_id: row.try_get("share_id")?,
        target_path: row.try_get("target_path")?,
        staging_name: row.try_get("staging_name")?,
        length: u64::try_from(length).map_err(|_| decode("longitud negativa"))?,
        offset: u64::try_from(offset).map_err(|_| decode("offset negativo"))?,
        policy: Policy::parse(&policy).ok_or_else(|| decode("política desconocida"))?,
        state: UploadState::parse(&state).ok_or_else(|| decode("estado de subida desconocido"))?,
        created_at: row.try_get("created_at")?,
        last_activity_at: row.try_get("last_activity_at")?,
        expires_at: row.try_get("expires_at")?,
        final_path: row.try_get("final_path")?,
        conflict: conflict
            .map(|c| ConflictReason::parse(&c).ok_or_else(|| decode("conflicto desconocido")))
            .transpose()?,
    })
}

/// Los tamaños se guardan como `INTEGER` (i64); el dominio no admite más.
fn int(value: u64) -> i64 {
    i64::try_from(value).unwrap_or(i64::MAX)
}

/// Inserta una subida. `Ok(false)` si ya hay otra activa hacia el mismo destino.
pub async fn insert(db: &Db, upload: &UploadRow) -> Result<bool, sqlx::Error> {
    let result = sqlx::query(
        "INSERT INTO uploads (id, user_id, share_id, target_path, staging_name, length,
             \"offset\", conflict_policy, state, created_at, last_activity_at, expires_at,
             final_path, conflict_reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&upload.id)
    .bind(&upload.user_id)
    .bind(&upload.share_id)
    .bind(&upload.target_path)
    .bind(&upload.staging_name)
    .bind(int(upload.length))
    .bind(int(upload.offset))
    .bind(upload.policy.as_str())
    .bind(upload.state.as_str())
    .bind(&upload.created_at)
    .bind(&upload.last_activity_at)
    .bind(&upload.expires_at)
    .bind(&upload.final_path)
    .bind(upload.conflict.map(ConflictReason::as_str))
    .execute(db.pool())
    .await;
    match result {
        Ok(_) => Ok(true),
        Err(sqlx::Error::Database(e)) if e.is_unique_violation() => Ok(false),
        Err(e) => Err(e),
    }
}

/// Subidas sin completar de un usuario (cupo por usuario).
pub async fn count_unfinished(db: &Db, user_id: &str) -> Result<u64, sqlx::Error> {
    let count: i64 = sqlx::query_scalar(&format!(
        "SELECT COUNT(*) FROM uploads WHERE user_id = ? AND state IN {ACTIVE}"
    ))
    .bind(user_id)
    .fetch_one(db.pool())
    .await?;
    Ok(u64::try_from(count).unwrap_or(0))
}

/// Subidas sin completar de un usuario, de la más antigua a la más reciente. Sin las que
/// se están borrando, que para su creador ya no existen.
pub async fn unfinished(db: &Db, user_id: &str) -> Result<Vec<UploadRow>, sqlx::Error> {
    sqlx::query(&format!(
        "SELECT {COLUMNS} FROM uploads
         WHERE user_id = ? AND state IN ('receiving', 'committing', 'conflict')
         ORDER BY created_at, id"
    ))
    .bind(user_id)
    .fetch_all(db.pool())
    .await?
    .iter()
    .map(row_to_upload)
    .collect()
}

pub async fn get(db: &Db, id: &str) -> Result<Option<UploadRow>, sqlx::Error> {
    sqlx::query(&format!("SELECT {COLUMNS} FROM uploads WHERE id = ?"))
        .bind(id)
        .fetch_optional(db.pool())
        .await?
        .as_ref()
        .map(row_to_upload)
        .transpose()
}

/// Anota actividad válida: renueva la caducidad.
pub async fn touch(
    db: &Db,
    id: &str,
    last_activity_at: &str,
    expires_at: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query("UPDATE uploads SET last_activity_at = ?, expires_at = ? WHERE id = ?")
        .bind(last_activity_at)
        .bind(expires_at)
        .bind(id)
        .execute(db.pool())
        .await?;
    Ok(())
}

/// Avanza el offset confirmado solo si sigue en `receiving` y en `from`.
pub async fn advance(
    db: &Db,
    id: &str,
    from: u64,
    to: u64,
    last_activity_at: &str,
    expires_at: &str,
) -> Result<bool, sqlx::Error> {
    let done = sqlx::query(
        "UPDATE uploads SET \"offset\" = ?, last_activity_at = ?, expires_at = ?
         WHERE id = ? AND state = 'receiving' AND \"offset\" = ? AND ? <= length",
    )
    .bind(int(to))
    .bind(last_activity_at)
    .bind(expires_at)
    .bind(id)
    .bind(int(from))
    .bind(int(to))
    .execute(db.pool())
    .await?;
    Ok(done.rows_affected() == 1)
}

/// Fija el offset (conciliación: el staging es más corto que lo anotado).
pub async fn set_offset(db: &Db, id: &str, offset: u64) -> Result<(), sqlx::Error> {
    sqlx::query("UPDATE uploads SET \"offset\" = ? WHERE id = ? AND ? <= length")
        .bind(int(offset))
        .bind(id)
        .bind(int(offset))
        .execute(db.pool())
        .await?;
    Ok(())
}

/// `from` → `committing` con la política elegida, solo si está completa.
pub async fn begin_commit(
    db: &Db,
    id: &str,
    from: UploadState,
    policy: Policy,
) -> Result<bool, sqlx::Error> {
    let done = sqlx::query(
        "UPDATE uploads SET state = 'committing', conflict_policy = ?
         WHERE id = ? AND state = ? AND \"offset\" = length",
    )
    .bind(policy.as_str())
    .bind(id)
    .bind(from.as_str())
    .execute(db.pool())
    .await?;
    Ok(done.rows_affected() == 1)
}

/// `committing` → `completed`, anotada en el historial; conserva la fila hasta
/// `expires_at`.
pub async fn complete(
    db: &Db,
    id: &str,
    final_path: Option<&str>,
    finished_at: &str,
    expires_at: &str,
) -> Result<bool, sqlx::Error> {
    let mut tx = db.pool().begin().await?;
    let done = sqlx::query(
        "UPDATE uploads SET state = 'completed', final_path = ?, conflict_reason = NULL,
             expires_at = ?
         WHERE id = ? AND state = 'committing'",
    )
    .bind(final_path)
    .bind(expires_at)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    let done = done.rows_affected() == 1;
    if done {
        upload_history::record(&mut tx, id, UploadResult::Completed, finished_at).await?;
    }
    tx.commit().await?;
    Ok(done)
}

/// `committing` → `conflict` con su motivo.
pub async fn set_conflict(db: &Db, id: &str, reason: ConflictReason) -> Result<bool, sqlx::Error> {
    let done = sqlx::query(
        "UPDATE uploads SET state = 'conflict', conflict_reason = ?
         WHERE id = ? AND state = 'committing'",
    )
    .bind(reason.as_str())
    .bind(id)
    .execute(db.pool())
    .await?;
    Ok(done.rows_affected() == 1)
}

/// Deshace `committing` (la publicación falló sin conflicto) volviendo a `to`.
pub async fn revert(db: &Db, id: &str, to: UploadState) -> Result<bool, sqlx::Error> {
    let done = sqlx::query("UPDATE uploads SET state = ? WHERE id = ? AND state = 'committing'")
        .bind(to.as_str())
        .bind(id)
        .execute(db.pool())
        .await?;
    Ok(done.rows_affected() == 1)
}

/// Fija el estado sin condiciones (solo la conciliación al arrancar).
pub async fn set_state(db: &Db, id: &str, state: UploadState) -> Result<(), sqlx::Error> {
    sqlx::query("UPDATE uploads SET state = ? WHERE id = ?")
        .bind(state.as_str())
        .bind(id)
        .execute(db.pool())
        .await?;
    Ok(())
}

/// Cualquier estado activo → `terminating`. Devuelve si cambió (o ya lo estaba).
pub async fn begin_terminate(db: &Db, id: &str) -> Result<bool, sqlx::Error> {
    let done = sqlx::query(&format!(
        "UPDATE uploads SET state = 'terminating' WHERE id = ? AND state IN {ACTIVE}"
    ))
    .bind(id)
    .execute(db.pool())
    .await?;
    Ok(done.rows_affected() == 1)
}

pub async fn delete(db: &Db, id: &str) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM uploads WHERE id = ?")
        .bind(id)
        .execute(db.pool())
        .await?;
    Ok(())
}

/// Borra la fila de una subida sin completar y la anota en el historial.
pub async fn delete_recorded(
    db: &Db,
    id: &str,
    result: UploadResult,
    finished_at: &str,
) -> Result<(), sqlx::Error> {
    let mut tx = db.pool().begin().await?;
    upload_history::record(&mut tx, id, result, finished_at).await?;
    sqlx::query("DELETE FROM uploads WHERE id = ?")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await
}

/// Subidas de todos los shares cuya caducidad venció (`expires_at <= now`).
pub async fn expired(db: &Db, now: &str) -> Result<Vec<UploadRow>, sqlx::Error> {
    sqlx::query(&format!(
        "SELECT {COLUMNS} FROM uploads WHERE expires_at <= ? ORDER BY expires_at, id"
    ))
    .bind(now)
    .fetch_all(db.pool())
    .await?
    .iter()
    .map(row_to_upload)
    .collect()
}

/// Todas las subidas del share, en cualquier estado (conciliación y pruebas).
pub async fn for_share(db: &Db, share_id: &str) -> Result<Vec<UploadRow>, sqlx::Error> {
    sqlx::query(&format!(
        "SELECT {COLUMNS} FROM uploads WHERE share_id = ? ORDER BY created_at, id"
    ))
    .bind(share_id)
    .fetch_all(db.pool())
    .await?
    .iter()
    .map(row_to_upload)
    .collect()
}

/// Nombres de staging registrados en el share (para detectar restos sin fila).
pub async fn staging_names(db: &Db, share_id: &str) -> Result<HashSet<String>, sqlx::Error> {
    sqlx::query("SELECT staging_name FROM uploads WHERE share_id = ?")
        .bind(share_id)
        .fetch_all(db.pool())
        .await?
        .iter()
        .map(|row| row.try_get("staging_name"))
        .collect()
}

/// Destinos ocupados por subidas activas del share (plan de subida).
pub async fn active_targets(db: &Db, share_id: &str) -> Result<HashSet<String>, sqlx::Error> {
    sqlx::query(&format!(
        "SELECT target_path FROM uploads WHERE share_id = ? AND state IN {ACTIVE}"
    ))
    .bind(share_id)
    .fetch_all(db.pool())
    .await?
    .iter()
    .map(|row| row.try_get("target_path"))
    .collect()
}
