//! Tabla `permissions`. Sin fila = `ninguno`.

use sqlx::Row;

use super::Db;
use crate::permissions::Level;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PermissionRow {
    pub user_id: String,
    pub share_id: String,
    pub level: Level,
}

fn row_to_permission(row: &sqlx::sqlite::SqliteRow) -> Result<PermissionRow, sqlx::Error> {
    let level: String = row.try_get("level")?;
    Ok(PermissionRow {
        user_id: row.try_get("user_id")?,
        share_id: row.try_get("share_id")?,
        level: Level::parse(&level)
            .ok_or_else(|| sqlx::Error::Decode("nivel desconocido".into()))?,
    })
}

pub async fn list_all(db: &Db) -> Result<Vec<PermissionRow>, sqlx::Error> {
    sqlx::query("SELECT user_id, share_id, level FROM permissions")
        .fetch_all(db.pool())
        .await?
        .iter()
        .map(row_to_permission)
        .collect()
}

pub async fn for_user(db: &Db, user_id: &str) -> Result<Vec<PermissionRow>, sqlx::Error> {
    sqlx::query("SELECT user_id, share_id, level FROM permissions WHERE user_id = ?")
        .bind(user_id)
        .fetch_all(db.pool())
        .await?
        .iter()
        .map(row_to_permission)
        .collect()
}

/// Nivel de un usuario en un share; sin fila, `ninguno`.
pub async fn level(db: &Db, user_id: &str, share_id: &str) -> Result<Level, sqlx::Error> {
    let row = sqlx::query("SELECT level FROM permissions WHERE user_id = ? AND share_id = ?")
        .bind(user_id)
        .bind(share_id)
        .fetch_optional(db.pool())
        .await?;
    match row {
        None => Ok(Level::None),
        Some(row) => {
            let level: String = row.try_get("level")?;
            Level::parse(&level).ok_or_else(|| sqlx::Error::Decode("nivel desconocido".into()))
        }
    }
}

/// Sustituye toda la matriz del usuario en una transacción. Las entradas con
/// `ninguno` simplemente no se guardan. Los permisos sobre shares quitados que no estén
/// en `entries` se conservan.
pub async fn replace(
    db: &Db,
    user_id: &str,
    entries: &[(String, Level)],
) -> Result<(), sqlx::Error> {
    let mut tx = db.pool().begin().await?;
    sqlx::query(
        "DELETE FROM permissions WHERE user_id = ?
         AND share_id IN (SELECT id FROM shares WHERE added = 1)",
    )
    .bind(user_id)
    .execute(&mut *tx)
    .await?;
    for (share_id, _) in entries {
        sqlx::query("DELETE FROM permissions WHERE user_id = ? AND share_id = ?")
            .bind(user_id)
            .bind(share_id)
            .execute(&mut *tx)
            .await?;
    }
    insert_all(&mut tx, user_id, entries).await?;
    tx.commit().await
}

/// Inserta las entradas distintas de `ninguno` dentro de una transacción abierta.
pub(super) async fn insert_all(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    user_id: &str,
    entries: &[(String, Level)],
) -> Result<(), sqlx::Error> {
    for (share_id, level) in entries {
        if *level == Level::None {
            continue;
        }
        sqlx::query("INSERT INTO permissions (user_id, share_id, level) VALUES (?, ?, ?)")
            .bind(user_id)
            .bind(share_id)
            .bind(level.as_str())
            .execute(&mut **tx)
            .await?;
    }
    Ok(())
}
