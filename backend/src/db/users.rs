//! Tabla `users`. Las protecciones del último admin son sentencias únicas: SQLite
//! serializa las escrituras, así que la comprobación y el cambio son atómicos.

use sqlx::Row;

use super::Db;
use crate::permissions::{Level, Role};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UserRow {
    pub id: String,
    pub username: String,
    pub password_hash: String,
    pub role: Role,
    pub created_at: String,
    pub updated_at: String,
}

pub struct NewUser<'a> {
    pub id: &'a str,
    pub username: &'a str,
    pub username_key: &'a str,
    pub password_hash: &'a str,
    pub role: Role,
    pub now: &'a str,
}

/// Resultado de una operación que protege al último admin.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Guarded {
    Done,
    NotFound,
    LastAdmin,
}

/// Resultado de una inserción con nombre único.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Inserted {
    Done,
    UsernameTaken,
    /// Solo en el primer arranque: ya había usuarios.
    AlreadyInitialized,
}

const COLUMNS: &str = "id, username, password_hash, role, created_at, updated_at";

fn row_to_user(row: &sqlx::sqlite::SqliteRow) -> Result<UserRow, sqlx::Error> {
    let role: String = row.try_get("role")?;
    Ok(UserRow {
        id: row.try_get("id")?,
        username: row.try_get("username")?,
        password_hash: row.try_get("password_hash")?,
        role: Role::parse(&role).ok_or_else(|| sqlx::Error::Decode("rol desconocido".into()))?,
        created_at: row.try_get("created_at")?,
        updated_at: row.try_get("updated_at")?,
    })
}

fn is_unique_violation(error: &sqlx::Error) -> bool {
    matches!(error, sqlx::Error::Database(e) if e.is_unique_violation())
}

pub async fn any_exists(db: &Db) -> Result<bool, sqlx::Error> {
    let row = sqlx::query("SELECT EXISTS (SELECT 1 FROM users) AS present")
        .fetch_one(db.pool())
        .await?;
    row.try_get::<bool, _>("present")
}

/// Crea el primer admin solo si la tabla está vacía, en una sola sentencia: dos
/// peticiones simultáneas no pueden crear dos (ADR 0010).
pub async fn insert_first_admin(db: &Db, user: &NewUser<'_>) -> Result<Inserted, sqlx::Error> {
    let result = sqlx::query(
        "INSERT INTO users (id, username, username_key, password_hash, role, created_at, updated_at)
         SELECT ?, ?, ?, ?, 'admin', ?, ? WHERE NOT EXISTS (SELECT 1 FROM users)",
    )
    .bind(user.id)
    .bind(user.username)
    .bind(user.username_key)
    .bind(user.password_hash)
    .bind(user.now)
    .bind(user.now)
    .execute(db.pool())
    .await?;
    Ok(if result.rows_affected() == 1 {
        Inserted::Done
    } else {
        Inserted::AlreadyInitialized
    })
}

/// Crea el usuario y su matriz de permisos en una sola transacción.
pub async fn insert(
    db: &Db,
    user: &NewUser<'_>,
    permissions: &[(String, Level)],
) -> Result<Inserted, sqlx::Error> {
    let mut tx = db.pool().begin().await?;
    let result = sqlx::query(
        "INSERT INTO users (id, username, username_key, password_hash, role, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(user.id)
    .bind(user.username)
    .bind(user.username_key)
    .bind(user.password_hash)
    .bind(user.role.as_str())
    .bind(user.now)
    .bind(user.now)
    .execute(&mut *tx)
    .await;
    match result {
        Ok(_) => {}
        Err(e) if is_unique_violation(&e) => return Ok(Inserted::UsernameTaken),
        Err(e) => return Err(e),
    }
    super::permissions::insert_all(&mut tx, user.id, permissions).await?;
    tx.commit().await?;
    Ok(Inserted::Done)
}

pub async fn find_by_id(db: &Db, id: &str) -> Result<Option<UserRow>, sqlx::Error> {
    sqlx::query(&format!("SELECT {COLUMNS} FROM users WHERE id = ?"))
        .bind(id)
        .fetch_optional(db.pool())
        .await?
        .as_ref()
        .map(row_to_user)
        .transpose()
}

pub async fn find_by_key(db: &Db, username_key: &str) -> Result<Option<UserRow>, sqlx::Error> {
    sqlx::query(&format!(
        "SELECT {COLUMNS} FROM users WHERE username_key = ?"
    ))
    .bind(username_key)
    .fetch_optional(db.pool())
    .await?
    .as_ref()
    .map(row_to_user)
    .transpose()
}

pub async fn list(db: &Db) -> Result<Vec<UserRow>, sqlx::Error> {
    sqlx::query(&format!(
        "SELECT {COLUMNS} FROM users ORDER BY username_key"
    ))
    .fetch_all(db.pool())
    .await?
    .iter()
    .map(row_to_user)
    .collect()
}

/// Cambia nombre y/o rol en una transacción. Degradar al último admin no se aplica.
pub async fn update(
    db: &Db,
    id: &str,
    username: Option<(&str, &str)>,
    role: Option<Role>,
    now: &str,
) -> Result<Result<Guarded, Inserted>, sqlx::Error> {
    let mut tx = db.pool().begin().await?;
    if let Some(role) = role {
        let result = sqlx::query(
            "UPDATE users SET role = ?, updated_at = ?
             WHERE id = ? AND NOT (role = 'admin' AND ? = 'user'
                 AND (SELECT count(*) FROM users WHERE role = 'admin') <= 1)",
        )
        .bind(role.as_str())
        .bind(now)
        .bind(id)
        .bind(role.as_str())
        .execute(&mut *tx)
        .await?;
        if result.rows_affected() == 0 {
            let exists = sqlx::query("SELECT 1 FROM users WHERE id = ?")
                .bind(id)
                .fetch_optional(&mut *tx)
                .await?
                .is_some();
            return Ok(Ok(if exists {
                Guarded::LastAdmin
            } else {
                Guarded::NotFound
            }));
        }
    }
    if let Some((username, key)) = username {
        let result = sqlx::query(
            "UPDATE users SET username = ?, username_key = ?, updated_at = ? WHERE id = ?",
        )
        .bind(username)
        .bind(key)
        .bind(now)
        .bind(id)
        .execute(&mut *tx)
        .await;
        match result {
            Ok(r) if r.rows_affected() == 0 => return Ok(Ok(Guarded::NotFound)),
            Ok(_) => {}
            Err(e) if is_unique_violation(&e) => return Ok(Err(Inserted::UsernameTaken)),
            Err(e) => return Err(e),
        }
    }
    tx.commit().await?;
    Ok(Ok(Guarded::Done))
}

/// Borra el usuario; sus sesiones, tokens y permisos caen en cascada.
pub async fn delete(db: &Db, id: &str) -> Result<Guarded, sqlx::Error> {
    let result = sqlx::query(
        "DELETE FROM users WHERE id = ? AND NOT (role = 'admin'
             AND (SELECT count(*) FROM users WHERE role = 'admin') <= 1)",
    )
    .bind(id)
    .execute(db.pool())
    .await?;
    if result.rows_affected() == 1 {
        return Ok(Guarded::Done);
    }
    Ok(if find_by_id(db, id).await?.is_some() {
        Guarded::LastAdmin
    } else {
        Guarded::NotFound
    })
}

/// Cambia el hash y cierra sesiones en una transacción. `keep_session` conserva la
/// sesión actual (cambio propio, RF-2); `None` las cierra todas (ADR 0015).
pub async fn set_password(
    db: &Db,
    id: &str,
    password_hash: &str,
    keep_session: Option<&str>,
    now: &str,
) -> Result<bool, sqlx::Error> {
    let mut tx = db.pool().begin().await?;
    let result = sqlx::query("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?")
        .bind(password_hash)
        .bind(now)
        .bind(id)
        .execute(&mut *tx)
        .await?;
    if result.rows_affected() == 0 {
        return Ok(false);
    }
    sqlx::query("DELETE FROM sessions WHERE user_id = ? AND id_hash IS NOT ?")
        .bind(id)
        .bind(keep_session)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(true)
}
