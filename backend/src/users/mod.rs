//! Gestión de usuarios por el admin (RF-3): alta, edición, borrado, restablecimiento
//! de contraseña y matriz de permisos. Protege al último admin en transacción.

use std::collections::{HashMap, HashSet};

use crate::auth::{password, Principal};
use crate::db::{self, permissions as perms_db, users};
use crate::error::{AppError, AppResult, ErrorCode};
use crate::permissions::{can_manage_users, Level, Role};
use crate::AppState;

pub const MAX_USERNAME_LENGTH: usize = 64;

/// Nombre de usuario: 1 a 64 caracteres ASCII entre letras, números, `.`, `_` y `-`
/// (ADR 0023).
pub fn validate_username(username: &str) -> AppResult<()> {
    let valid_chars = username
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'));
    if username.is_empty() || username.len() > MAX_USERNAME_LENGTH || !valid_chars {
        return Err(AppError::invalid(format!(
            "El nombre de usuario debe tener entre 1 y {MAX_USERNAME_LENGTH} caracteres: \
             letras, números, «.», «_» o «-»."
        )));
    }
    Ok(())
}

/// Clave de unicidad y de login: el nombre en minúsculas (ADR 0010).
pub fn normalize_username(username: &str) -> String {
    username.to_lowercase()
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UserSummary {
    pub id: String,
    pub username: String,
    pub role: Role,
    pub created_at: String,
    /// Número de shares con `ver` y con `editar`.
    pub view_count: usize,
    pub edit_count: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UserDetail {
    pub id: String,
    pub username: String,
    pub role: Role,
    pub created_at: String,
    pub updated_at: String,
    pub permissions: Vec<(String, Level)>,
}

pub struct NewUserInput<'a> {
    pub username: &'a str,
    pub password: &'a str,
    pub role: Role,
    pub permissions: &'a [(String, Level)],
}

fn require_admin(principal: &Principal) -> AppResult<()> {
    if can_manage_users(principal.role) {
        Ok(())
    } else {
        Err(AppError::forbidden())
    }
}

fn last_admin() -> AppError {
    AppError::conflict(
        "Es el único administrador. Nombra a otro antes de cambiarle el rol o eliminarlo.",
    )
}

fn username_taken() -> AppError {
    AppError::conflict("Ese nombre de usuario ya existe.")
}

/// Comprueba que la matriz no repite shares y solo nombra shares conocidos. Uno quitado
/// vale: pudo quitarse con la pantalla de permisos ya abierta.
fn validate_matrix(state: &AppState, entries: &[(String, Level)]) -> AppResult<()> {
    let registry = state.shares.current();
    let mut seen = HashSet::new();
    for (share_id, _) in entries {
        if !seen.insert(share_id.as_str()) {
            return Err(AppError::invalid(
                "Una carpeta aparece repetida en los permisos.",
            ));
        }
        if registry.known(share_id).is_none() {
            return Err(AppError::invalid("Carpeta compartida desconocida."));
        }
    }
    Ok(())
}

pub async fn list(state: &AppState, principal: &Principal) -> AppResult<Vec<UserSummary>> {
    require_admin(principal)?;
    let mut counts: HashMap<String, (usize, usize)> = HashMap::new();
    let registry = state.shares.current();
    for row in perms_db::list_all(&state.db).await? {
        if registry.get(&row.share_id).is_none() {
            continue;
        }
        let entry = counts.entry(row.user_id).or_default();
        match row.level {
            Level::View => entry.0 += 1,
            Level::Edit => entry.1 += 1,
            Level::None => {}
        }
    }
    Ok(users::list(&state.db)
        .await?
        .into_iter()
        .map(|user| {
            let (view_count, edit_count) = counts.get(&user.id).copied().unwrap_or_default();
            UserSummary {
                id: user.id,
                username: user.username,
                role: user.role,
                created_at: user.created_at,
                view_count,
                edit_count,
            }
        })
        .collect())
}

pub async fn get(state: &AppState, principal: &Principal, user_id: &str) -> AppResult<UserDetail> {
    require_admin(principal)?;
    let user = users::find_by_id(&state.db, user_id)
        .await?
        .ok_or_else(AppError::not_found)?;
    let registry = state.shares.current();
    let permissions = perms_db::for_user(&state.db, user_id)
        .await?
        .into_iter()
        .filter(|row| registry.get(&row.share_id).is_some())
        .map(|row| (row.share_id, row.level))
        .collect();
    Ok(UserDetail {
        id: user.id,
        username: user.username,
        role: user.role,
        created_at: user.created_at,
        updated_at: user.updated_at,
        permissions,
    })
}

pub async fn create(
    state: &AppState,
    principal: &Principal,
    input: NewUserInput<'_>,
) -> AppResult<UserDetail> {
    require_admin(principal)?;
    validate_username(input.username)?;
    password::validate(input.password)?;
    validate_matrix(state, input.permissions)?;
    let hash = state.hasher.hash(input.password).await?;
    let id = db::new_id();
    let now = db::timestamp(state.clock.now());
    let new = users::NewUser {
        id: &id,
        username: input.username,
        username_key: &normalize_username(input.username),
        password_hash: &hash,
        role: input.role,
        now: &now,
    };
    match users::insert(&state.db, &new, input.permissions).await? {
        users::Inserted::Done => {}
        _ => return Err(username_taken()),
    }
    tracing::info!(by = %principal.username, user = %input.username, "usuario creado");
    get(state, principal, &id).await
}

pub async fn update(
    state: &AppState,
    principal: &Principal,
    user_id: &str,
    username: Option<&str>,
    role: Option<Role>,
) -> AppResult<UserDetail> {
    require_admin(principal)?;
    if let Some(username) = username {
        validate_username(username)?;
    }
    let key = username.map(normalize_username);
    let now = db::timestamp(state.clock.now());
    let outcome =
        users::update(&state.db, user_id, username.zip(key.as_deref()), role, &now).await?;
    match outcome {
        Ok(users::Guarded::Done) => get(state, principal, user_id).await,
        Ok(users::Guarded::NotFound) => Err(AppError::not_found()),
        Ok(users::Guarded::LastAdmin) => Err(last_admin()),
        Err(_) => Err(username_taken()),
    }
}

pub async fn delete(state: &AppState, principal: &Principal, user_id: &str) -> AppResult<()> {
    require_admin(principal)?;
    match users::delete(&state.db, user_id).await? {
        users::Guarded::Done => {
            tracing::info!(by = %principal.username, user_id, "usuario borrado");
            Ok(())
        }
        users::Guarded::NotFound => Err(AppError::not_found()),
        users::Guarded::LastAdmin => Err(last_admin()),
    }
}

/// Restablecimiento por el admin: cierra todas las sesiones del usuario y conserva
/// sus tokens MCP (ADR 0015).
pub async fn reset_password(
    state: &AppState,
    principal: &Principal,
    user_id: &str,
    new_password: &str,
) -> AppResult<()> {
    require_admin(principal)?;
    password::validate(new_password)?;
    let hash = state.hasher.hash(new_password).await?;
    let now = db::timestamp(state.clock.now());
    if users::set_password(&state.db, user_id, &hash, None, &now).await? {
        Ok(())
    } else {
        Err(AppError::not_found())
    }
}

/// Sustituye la matriz completa del usuario de forma atómica. Los permisos sobre
/// carpetas quitadas se conservan, por si vuelven.
pub async fn replace_permissions(
    state: &AppState,
    principal: &Principal,
    user_id: &str,
    entries: &[(String, Level)],
) -> AppResult<()> {
    require_admin(principal)?;
    validate_matrix(state, entries)?;
    if users::find_by_id(&state.db, user_id).await?.is_none() {
        return Err(AppError::not_found());
    }
    perms_db::replace(&state.db, user_id, entries)
        .await
        .map_err(|e| match &e {
            // El usuario se borró entre la comprobación y la escritura.
            sqlx::Error::Database(db) if db.is_foreign_key_violation() => {
                AppError::new(ErrorCode::NotFound, "No existe.")
            }
            _ => AppError::from(e),
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn usernames_follow_adr_0023() {
        for valid in ["ana", "Ana.Lopez", "user_1", "a-b", &"x".repeat(64)] {
            assert!(validate_username(valid).is_ok(), "{valid}");
        }
        for invalid in ["", "ana lopez", "josé", "a/b", " ana", &"x".repeat(65)] {
            assert!(validate_username(invalid).is_err(), "{invalid}");
        }
    }

    #[test]
    fn normalized_key_ignores_case() {
        assert_eq!(normalize_username("Ana.Lopez"), "ana.lopez");
    }
}
