//! Tabla `sessions`. Se guarda el SHA-256 del token de la cookie, nunca el token.

use sqlx::Row;

use super::Db;
use crate::permissions::Role;

/// Sesión válida con los datos de su usuario.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionRow {
    pub id_hash: String,
    pub user_id: String,
    pub username: String,
    pub role: Role,
    pub csrf_token: String,
    pub expires_at: String,
}

pub async fn insert(
    db: &Db,
    id_hash: &str,
    user_id: &str,
    csrf_token: &str,
    now: &str,
    expires_at: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO sessions (id_hash, user_id, csrf_token, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?)",
    )
    .bind(id_hash)
    .bind(user_id)
    .bind(csrf_token)
    .bind(now)
    .bind(expires_at)
    .execute(db.pool())
    .await?;
    Ok(())
}

/// Sesión no caducada en `now`.
pub async fn find_valid(
    db: &Db,
    id_hash: &str,
    now: &str,
) -> Result<Option<SessionRow>, sqlx::Error> {
    let Some(row) = sqlx::query(
        "SELECT s.id_hash, s.user_id, u.username, u.role, s.csrf_token, s.expires_at
         FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.id_hash = ? AND s.expires_at > ?",
    )
    .bind(id_hash)
    .bind(now)
    .fetch_optional(db.pool())
    .await?
    else {
        return Ok(None);
    };
    let role: String = row.try_get("role")?;
    Ok(Some(SessionRow {
        id_hash: row.try_get("id_hash")?,
        user_id: row.try_get("user_id")?,
        username: row.try_get("username")?,
        role: Role::parse(&role).ok_or_else(|| sqlx::Error::Decode("rol desconocido".into()))?,
        csrf_token: row.try_get("csrf_token")?,
        expires_at: row.try_get("expires_at")?,
    }))
}

/// Alarga la sesión a `expires_at` solo si su vencimiento actual es anterior a
/// `renew_before` (renovación como mucho una vez por hora, ADR 0023).
pub async fn extend(
    db: &Db,
    id_hash: &str,
    expires_at: &str,
    renew_before: &str,
) -> Result<bool, sqlx::Error> {
    let result =
        sqlx::query("UPDATE sessions SET expires_at = ? WHERE id_hash = ? AND expires_at < ?")
            .bind(expires_at)
            .bind(id_hash)
            .bind(renew_before)
            .execute(db.pool())
            .await?;
    Ok(result.rows_affected() == 1)
}

pub async fn delete(db: &Db, id_hash: &str) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM sessions WHERE id_hash = ?")
        .bind(id_hash)
        .execute(db.pool())
        .await?;
    Ok(())
}

pub async fn delete_expired(db: &Db, now: &str) -> Result<u64, sqlx::Error> {
    let result = sqlx::query("DELETE FROM sessions WHERE expires_at <= ?")
        .bind(now)
        .execute(db.pool())
        .await?;
    Ok(result.rows_affected())
}
