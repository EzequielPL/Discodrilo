//! Tabla `mcp_tokens`. Se guarda el SHA-256 del secreto; revocar marca `revoked_at`.

use sqlx::Row;

use super::Db;
use crate::permissions::Role;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TokenRow {
    pub id: String,
    pub name: String,
    pub created_at: String,
    pub last_used_at: Option<String>,
}

/// Dueño de un token activo.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TokenOwner {
    pub token_id: String,
    pub user_id: String,
    pub username: String,
    pub role: Role,
}

pub async fn insert(
    db: &Db,
    id: &str,
    user_id: &str,
    name: &str,
    token_hash: &str,
    now: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO mcp_tokens (id, user_id, name, token_hash, created_at) VALUES (?, ?, ?, ?, ?)",
    )
    .bind(id)
    .bind(user_id)
    .bind(name)
    .bind(token_hash)
    .bind(now)
    .execute(db.pool())
    .await?;
    Ok(())
}

pub async fn list_active(db: &Db, user_id: &str) -> Result<Vec<TokenRow>, sqlx::Error> {
    sqlx::query(
        "SELECT id, name, created_at, last_used_at FROM mcp_tokens
         WHERE user_id = ? AND revoked_at IS NULL ORDER BY created_at",
    )
    .bind(user_id)
    .fetch_all(db.pool())
    .await?
    .iter()
    .map(|row| {
        Ok(TokenRow {
            id: row.try_get("id")?,
            name: row.try_get("name")?,
            created_at: row.try_get("created_at")?,
            last_used_at: row.try_get("last_used_at")?,
        })
    })
    .collect()
}

/// Revoca un token activo del usuario. `false` si no existe o no es suyo.
pub async fn revoke(db: &Db, id: &str, user_id: &str, now: &str) -> Result<bool, sqlx::Error> {
    let result = sqlx::query(
        "UPDATE mcp_tokens SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL",
    )
    .bind(now)
    .bind(id)
    .bind(user_id)
    .execute(db.pool())
    .await?;
    Ok(result.rows_affected() == 1)
}

pub async fn find_active(db: &Db, token_hash: &str) -> Result<Option<TokenOwner>, sqlx::Error> {
    let Some(row) = sqlx::query(
        "SELECT t.id, t.user_id, u.username, u.role FROM mcp_tokens t
         JOIN users u ON u.id = t.user_id
         WHERE t.token_hash = ? AND t.revoked_at IS NULL",
    )
    .bind(token_hash)
    .fetch_optional(db.pool())
    .await?
    else {
        return Ok(None);
    };
    let role: String = row.try_get("role")?;
    Ok(Some(TokenOwner {
        token_id: row.try_get("id")?,
        user_id: row.try_get("user_id")?,
        username: row.try_get("username")?,
        role: Role::parse(&role).ok_or_else(|| sqlx::Error::Decode("rol desconocido".into()))?,
    }))
}

/// Registra el uso si el anterior es más antiguo que `touch_before`.
pub async fn touch(db: &Db, id: &str, now: &str, touch_before: &str) -> Result<(), sqlx::Error> {
    sqlx::query(
        "UPDATE mcp_tokens SET last_used_at = ?
         WHERE id = ? AND (last_used_at IS NULL OR last_used_at < ?)",
    )
    .bind(now)
    .bind(id)
    .bind(touch_before)
    .execute(db.pool())
    .await?;
    Ok(())
}
