//! Descubrimiento de carpetas compartidas bajo `/shares` al arrancar (§4),
//! disponibilidad, solo lectura y espacio libre. Conserva permisos de shares ausentes.

use std::collections::HashMap;
use std::path::Path;

use crate::auth::Principal;
use crate::db::{self, permissions as perms_db, shares as shares_db};
use crate::error::{AppError, AppResult};
use crate::filesystem;
use crate::permissions::{check, Capability, Level, Role};
use crate::AppState;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Share {
    pub id: String,
    pub name: String,
    /// Montado en este arranque.
    pub available: bool,
    pub read_only: bool,
    pub last_seen_at: String,
}

/// Shares conocidos y su estado en este arranque.
#[derive(Debug, Clone, Default)]
pub struct Registry {
    shares: Vec<Share>,
    by_id: HashMap<String, usize>,
}

impl Registry {
    /// Detecta los shares de `root` y los registra en la base de datos.
    pub async fn discover(db: &db::Db, root: &Path, now: &str) -> Result<Self, sqlx::Error> {
        let root = root.to_owned();
        let discovered = tokio::task::spawn_blocking(move || filesystem::discover_shares(&root))
            .await
            .map_err(|e| sqlx::Error::Protocol(e.to_string()))?
            .unwrap_or_else(|error| {
                tracing::warn!(%error, "no se pudo leer el directorio de shares");
                Vec::new()
            });
        let names: Vec<String> = discovered.iter().map(|s| s.name.clone()).collect();
        let rows = shares_db::sync(db, &names, now).await?;
        let shares = rows
            .into_iter()
            .map(|row| {
                let found = discovered.iter().find(|s| s.name == row.name);
                Share {
                    id: row.id,
                    name: row.name,
                    available: found.is_some(),
                    read_only: found.is_some_and(|s| s.read_only),
                    last_seen_at: row.last_seen_at,
                }
            })
            .collect::<Vec<_>>();
        tracing::info!(
            available = shares.iter().filter(|s| s.available).count(),
            known = shares.len(),
            "shares detectados"
        );
        Ok(Self::from_shares(shares))
    }

    pub fn from_shares(shares: Vec<Share>) -> Self {
        let by_id = shares
            .iter()
            .enumerate()
            .map(|(i, s)| (s.id.clone(), i))
            .collect();
        Self { shares, by_id }
    }

    pub fn get(&self, id: &str) -> Option<&Share> {
        self.by_id.get(id).map(|&i| &self.shares[i])
    }

    pub fn all(&self) -> &[Share] {
        &self.shares
    }
}

/// Share visible para un usuario.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VisibleShare {
    pub id: String,
    pub name: String,
    /// Nivel efectivo (`view` o `edit`; el admin siempre `edit`).
    pub access: Level,
    pub read_only: bool,
    pub free_bytes: Option<u64>,
}

/// Shares montados a los que el usuario tiene acceso (RF-3: solo ve esos).
pub async fn list_for(state: &AppState, principal: &Principal) -> AppResult<Vec<VisibleShare>> {
    let levels: HashMap<String, Level> = perms_db::for_user(&state.db, &principal.user_id)
        .await?
        .into_iter()
        .map(|row| (row.share_id, row.level))
        .collect();
    let mut visible = Vec::new();
    for share in state.shares.all().iter().filter(|s| s.available) {
        let level = levels.get(&share.id).copied().unwrap_or(Level::None);
        if check(principal.role, level, share.read_only, Capability::See).is_err() {
            continue;
        }
        let access = match principal.role {
            Role::Admin => Level::Edit,
            Role::User => level,
        };
        let root = state.config.shares_dir.clone();
        let name = share.name.clone();
        let free_bytes = tokio::task::spawn_blocking(move || filesystem::free_space(&root, &name))
            .await
            .map_err(AppError::internal)?;
        visible.push(VisibleShare {
            id: share.id.clone(),
            name: share.name.clone(),
            access,
            read_only: share.read_only,
            free_bytes,
        });
    }
    Ok(visible)
}

/// Todos los shares, incluidos los ausentes, para la matriz de permisos.
pub fn list_all(state: &AppState, principal: &Principal) -> AppResult<Vec<Share>> {
    if !crate::permissions::can_manage_users(principal.role) {
        return Err(AppError::forbidden());
    }
    Ok(state.shares.all().to_vec())
}
