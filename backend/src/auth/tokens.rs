//! Tokens MCP personales (RF-11, ADR 0023): se muestran una vez, se guarda su
//! SHA-256 y cada uso actúa con los permisos actuales de su dueño.

use time::Duration;

use super::secrets::{new_mcp_token, sha256_hex, TOKEN_PREFIX};
use super::Principal;
use crate::db::{self, tokens};
use crate::error::{AppError, AppResult};
use crate::AppState;

pub const MAX_NAME_LENGTH: usize = 64;
/// Intervalo mínimo entre actualizaciones de `last_used_at`.
const TOUCH_INTERVAL: Duration = Duration::minutes(1);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TokenInfo {
    pub id: String,
    pub name: String,
    pub created_at: String,
    pub last_used_at: Option<String>,
}

/// Token recién creado; `secret` no se vuelve a mostrar.
#[derive(Debug, Clone)]
pub struct CreatedToken {
    pub info: TokenInfo,
    pub secret: String,
}

fn validate_name(name: &str) -> AppResult<&str> {
    let name = name.trim();
    let length = name.chars().count();
    if length == 0 || length > MAX_NAME_LENGTH || name.chars().any(char::is_control) {
        return Err(AppError::invalid(format!(
            "El nombre del token debe tener entre 1 y {MAX_NAME_LENGTH} caracteres."
        )));
    }
    Ok(name)
}

pub async fn list(state: &AppState, principal: &Principal) -> AppResult<Vec<TokenInfo>> {
    Ok(tokens::list_active(&state.db, &principal.user_id)
        .await?
        .into_iter()
        .map(|row| TokenInfo {
            id: row.id,
            name: row.name,
            created_at: row.created_at,
            last_used_at: row.last_used_at,
        })
        .collect())
}

pub async fn create(
    state: &AppState,
    principal: &Principal,
    name: &str,
) -> AppResult<CreatedToken> {
    let name = validate_name(name)?;
    let secret = new_mcp_token();
    let id = db::new_id();
    let now = db::timestamp(state.clock.now());
    tokens::insert(
        &state.db,
        &id,
        &principal.user_id,
        name,
        &sha256_hex(&secret),
        &now,
    )
    .await?;
    Ok(CreatedToken {
        info: TokenInfo {
            id,
            name: name.to_owned(),
            created_at: now,
            last_used_at: None,
        },
        secret,
    })
}

/// Revoca un token propio; el de otro usuario responde como inexistente.
pub async fn revoke(state: &AppState, principal: &Principal, token_id: &str) -> AppResult<()> {
    let now = db::timestamp(state.clock.now());
    if tokens::revoke(&state.db, token_id, &principal.user_id, &now).await? {
        Ok(())
    } else {
        Err(AppError::not_found())
    }
}

/// Autentica un `Authorization: Bearer` (MCP). Token desconocido o revocado → 401.
pub async fn authenticate(state: &AppState, secret: &str) -> AppResult<Principal> {
    if !secret.starts_with(TOKEN_PREFIX) {
        return Err(AppError::unauthenticated());
    }
    let owner = tokens::find_active(&state.db, &sha256_hex(secret))
        .await?
        .ok_or_else(AppError::unauthenticated)?;
    let now = state.clock.now();
    tokens::touch(
        &state.db,
        &owner.token_id,
        &db::timestamp(now),
        &db::timestamp(now - TOUCH_INTERVAL),
    )
    .await?;
    Ok(Principal {
        user_id: owner.user_id,
        username: owner.username,
        role: owner.role,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn token_names_are_trimmed_and_bounded() {
        assert_eq!(validate_name("  portátil  ").ok(), Some("portátil"));
        assert!(validate_name("   ").is_err());
        assert!(validate_name(&"ñ".repeat(MAX_NAME_LENGTH)).is_ok());
        assert!(validate_name(&"ñ".repeat(MAX_NAME_LENGTH + 1)).is_err());
        assert!(validate_name("a\nb").is_err());
    }
}
