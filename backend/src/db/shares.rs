//! Tabla `shares`: un share se identifica por su clave, el nombre del montaje y la
//! ruta de la carpeta dentro de él (ADR 0007, ADR 0034). Los ausentes y los quitados se
//! conservan con sus permisos por si vuelven.

use sqlx::Row;

use super::{new_id, Db};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ShareRow {
    pub id: String,
    /// Montaje («Disco E») o montaje y ruta («Disco E/Fotos/2024»).
    pub key: String,
    /// Añadido por el admin; si no, se quitó.
    pub added: bool,
    pub last_seen_at: String,
}

fn row_to_share(row: &sqlx::sqlite::SqliteRow) -> Result<ShareRow, sqlx::Error> {
    Ok(ShareRow {
        id: row.try_get("id")?,
        key: row.try_get("name")?,
        added: row.try_get("added")?,
        last_seen_at: row.try_get("last_seen_at")?,
    })
}

/// Todos los shares conocidos, también los quitados.
pub async fn list(db: &Db) -> Result<Vec<ShareRow>, sqlx::Error> {
    sqlx::query("SELECT id, name, added, last_seen_at FROM shares ORDER BY name")
        .fetch_all(db.pool())
        .await?
        .iter()
        .map(row_to_share)
        .collect()
}

/// Anota que esos shares están presentes en este arranque.
pub async fn mark_seen(db: &Db, ids: &[&str], now: &str) -> Result<(), sqlx::Error> {
    let mut tx = db.pool().begin().await?;
    for id in ids {
        sqlx::query("UPDATE shares SET last_seen_at = ? WHERE id = ?")
            .bind(now)
            .bind(id)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await
}

/// Añade un share. Si ya se conocía recupera su id, sus permisos y su papelera, y lo
/// que hay en ella no se purga antes de `purge_after`: mientras estuvo quitado no se
/// podía restaurar.
pub async fn add(
    db: &Db,
    key: &str,
    now: &str,
    purge_after: &str,
) -> Result<ShareRow, sqlx::Error> {
    let mut tx = db.pool().begin().await?;
    let row = sqlx::query(
        "INSERT INTO shares (id, name, added, first_seen_at, last_seen_at) VALUES (?, ?, 1, ?, ?)
         ON CONFLICT (name) DO UPDATE SET added = 1, last_seen_at = excluded.last_seen_at
         RETURNING id, name, added, last_seen_at",
    )
    .bind(new_id())
    .bind(key)
    .bind(now)
    .bind(now)
    .fetch_one(&mut *tx)
    .await?;
    let share = row_to_share(&row)?;
    sqlx::query("UPDATE trash_entries SET purge_after = ? WHERE share_id = ? AND purge_after < ?")
        .bind(purge_after)
        .bind(&share.id)
        .bind(purge_after)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(share)
}

/// Quita un share sin borrar nada más.
pub async fn remove(db: &Db, id: &str) -> Result<(), sqlx::Error> {
    sqlx::query("UPDATE shares SET added = 0 WHERE id = ?")
        .bind(id)
        .execute(db.pool())
        .await?;
    Ok(())
}
