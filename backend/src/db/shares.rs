//! Tabla `shares`: un share se identifica por su nombre (ADR 0007). Los ausentes se
//! conservan con sus permisos por si reaparecen.

use sqlx::Row;

use super::{new_id, Db};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ShareRow {
    pub id: String,
    pub name: String,
    pub last_seen_at: String,
}

/// Registra los shares presentes (nuevos o reaparecidos) y devuelve todos.
pub async fn sync(db: &Db, names: &[String], now: &str) -> Result<Vec<ShareRow>, sqlx::Error> {
    let mut tx = db.pool().begin().await?;
    for name in names {
        sqlx::query(
            "INSERT INTO shares (id, name, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?)
             ON CONFLICT (name) DO UPDATE SET last_seen_at = excluded.last_seen_at",
        )
        .bind(new_id())
        .bind(name)
        .bind(now)
        .bind(now)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    list(db).await
}

pub async fn list(db: &Db) -> Result<Vec<ShareRow>, sqlx::Error> {
    sqlx::query("SELECT id, name, last_seen_at FROM shares ORDER BY name")
        .fetch_all(db.pool())
        .await?
        .iter()
        .map(|row| {
            Ok(ShareRow {
                id: row.try_get("id")?,
                name: row.try_get("name")?,
                last_seen_at: row.try_get("last_seen_at")?,
            })
        })
        .collect()
}
