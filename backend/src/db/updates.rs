//! Tabla `update_check` (RF-12, ADR 0031): fila única con el interruptor del aviso y
//! la última respuesta de GitHub.

use sqlx::Row;

use super::Db;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UpdateCheckRow {
    pub enabled: bool,
    pub checked_at: Option<String>,
    /// Última versión publicada y su fecha.
    pub latest: Option<(String, String)>,
}

pub async fn get(db: &Db) -> Result<UpdateCheckRow, sqlx::Error> {
    let row = sqlx::query(
        "SELECT enabled, checked_at, latest_version, published_at FROM update_check WHERE id = 1",
    )
    .fetch_one(db.pool())
    .await?;
    let version: Option<String> = row.try_get("latest_version")?;
    let published_at: Option<String> = row.try_get("published_at")?;
    Ok(UpdateCheckRow {
        enabled: row.try_get("enabled")?,
        checked_at: row.try_get("checked_at")?,
        latest: version.zip(published_at),
    })
}

pub async fn set_enabled(db: &Db, enabled: bool) -> Result<(), sqlx::Error> {
    sqlx::query("UPDATE update_check SET enabled = ? WHERE id = 1")
        .bind(enabled)
        .execute(db.pool())
        .await?;
    Ok(())
}

/// Anota una consulta terminada: `latest` es la versión y su fecha de publicación.
pub async fn record(
    db: &Db,
    checked_at: &str,
    latest: Option<(&str, &str)>,
) -> Result<(), sqlx::Error> {
    let (version, published_at) = latest.unzip();
    sqlx::query(
        "UPDATE update_check SET checked_at = ?, latest_version = ?, published_at = ? WHERE id = 1",
    )
    .bind(checked_at)
    .bind(version)
    .bind(published_at)
    .execute(db.pool())
    .await?;
    Ok(())
}
