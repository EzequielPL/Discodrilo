//! Descubrimiento de carpetas compartidas bajo `/shares` al arrancar (§4),
//! disponibilidad, solo lectura y espacio libre. Conserva permisos de shares ausentes.

pub mod browse;
pub mod manage;

use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;

use crate::auth::Principal;
use crate::db::{self, permissions as perms_db, shares as shares_db};
use crate::error::{AppError, AppResult, ErrorCode};
use crate::filesystem::{self, FsResult, ShareRoot};
use crate::permissions::{check, Capability, Denial, Level, Role};
use crate::search::fold;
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

/// Shares conocidos y su estado en este arranque, con la raíz confinada de los
/// montados (ADR 0020).
#[derive(Debug, Clone, Default)]
pub struct Registry {
    shares: Vec<Share>,
    by_id: HashMap<String, usize>,
    roots: HashMap<String, Arc<ShareRoot>>,
}

impl Registry {
    /// Detecta los shares de `root` y los registra en la base de datos.
    pub async fn discover(db: &db::Db, root: &Path, now: &str) -> Result<Self, sqlx::Error> {
        let root = root.to_owned();
        let shares_root = root.to_owned();
        let discovered = tokio::task::spawn_blocking(move || {
            let found = filesystem::discover_shares(&shares_root).unwrap_or_else(|error| {
                tracing::warn!(%error, "no se pudo leer el directorio de shares");
                Vec::new()
            });
            found
                .into_iter()
                .filter_map(|share| match filesystem::open_share(&shares_root, &share.name) {
                    Ok(dir) => Some((share, Arc::new(dir))),
                    Err(error) => {
                        tracing::warn!(%error, share = %share.name, "no se pudo abrir el share");
                        None
                    }
                })
                .collect::<Vec<_>>()
        })
        .await
        .map_err(|e| sqlx::Error::Protocol(e.to_string()))?;
        let names: Vec<String> = discovered.iter().map(|(s, _)| s.name.clone()).collect();
        let rows = shares_db::sync(db, &names, now).await?;
        let mut roots = HashMap::new();
        let mut shares = rows
            .into_iter()
            .map(|row| {
                let found = discovered.iter().find(|(s, _)| s.name == row.name);
                if let Some((_, dir)) = found {
                    roots.insert(row.id.clone(), dir.clone());
                }
                Share {
                    id: row.id,
                    name: row.name,
                    available: found.is_some(),
                    read_only: found.is_some_and(|(s, _)| s.read_only),
                    last_seen_at: row.last_seen_at,
                }
            })
            .collect::<Vec<_>>();
        // Mismo orden que el explorador por nombre: sin distinguir mayúsculas ni
        // acentos y, a igualdad, por el nombre exacto (ADR 0027 §68).
        shares.sort_by(|a, b| {
            fold(&a.name)
                .cmp(&fold(&b.name))
                .then_with(|| a.name.cmp(&b.name))
        });
        tracing::info!(
            available = shares.iter().filter(|s| s.available).count(),
            known = shares.len(),
            "shares detectados"
        );
        let mut registry = Self::from_shares(shares);
        registry.roots = roots;
        Ok(registry)
    }

    pub fn from_shares(shares: Vec<Share>) -> Self {
        let by_id = shares
            .iter()
            .enumerate()
            .map(|(i, s)| (s.id.clone(), i))
            .collect();
        Self {
            shares,
            by_id,
            roots: HashMap::new(),
        }
    }

    pub fn get(&self, id: &str) -> Option<&Share> {
        self.by_id.get(id).map(|&i| &self.shares[i])
    }

    pub fn all(&self) -> &[Share] {
        &self.shares
    }

    /// Marca un share como de solo lectura (o no). Solo para pruebas de integración:
    /// en producción el estado sale del montaje real al arrancar.
    #[doc(hidden)]
    pub fn set_read_only(&mut self, id: &str, read_only: bool) {
        if let Some(&i) = self.by_id.get(id) {
            self.shares[i].read_only = read_only;
        }
    }

    /// Raíz confinada de un share montado.
    pub fn root(&self, id: &str) -> Option<Arc<ShareRoot>> {
        self.roots.get(id).cloned()
    }
}

/// Acceso autorizado a un share montado para una capacidad concreta.
#[derive(Debug, Clone)]
pub struct ShareAccess {
    pub share: Share,
    pub root: Arc<ShareRoot>,
    /// Nivel efectivo del usuario (`edit` para el admin).
    pub level: Level,
}

impl ShareAccess {
    /// Ejecuta una operación de disco fuera del executor (skill backend-dominio).
    pub async fn run<T: Send + 'static>(
        &self,
        work: impl FnOnce(&ShareRoot) -> FsResult<T> + Send + 'static,
    ) -> AppResult<T> {
        let root = self.root.clone();
        tokio::task::spawn_blocking(move || work(&root))
            .await
            .map_err(AppError::internal)?
            .map_err(AppError::from)
    }
}

/// Autoriza `capability` sobre un share. Los permisos se leen en cada llamada.
/// Id inexistente → 404; sin permiso → 403 (ADR 0014); `ro` → `SHARE_READ_ONLY`;
/// conocido pero no montado → 503 `SHARE_UNAVAILABLE`.
pub async fn access(
    state: &AppState,
    principal: &Principal,
    share_id: &str,
    capability: Capability,
) -> AppResult<ShareAccess> {
    let share = state
        .shares
        .get(share_id)
        .cloned()
        .ok_or_else(AppError::not_found)?;
    let level = perms_db::level(&state.db, &principal.user_id, share_id).await?;
    match check(principal.role, level, share.read_only, capability) {
        Ok(()) => {}
        Err(Denial::Forbidden) => return Err(AppError::forbidden()),
        Err(Denial::ReadOnly) => {
            return Err(AppError::new(
                ErrorCode::ShareReadOnly,
                "La carpeta compartida es de solo lectura.",
            ))
        }
    }
    let root = state.shares.root(share_id).ok_or_else(|| {
        AppError::new(
            ErrorCode::ShareUnavailable,
            "La carpeta compartida no está montada.",
        )
    })?;
    let level = match principal.role {
        Role::Admin => Level::Edit,
        Role::User => level,
    };
    Ok(ShareAccess { share, root, level })
}

/// Ids de los shares montados en los que el usuario tiene `capability`, en el orden
/// del registro: los mismos que aceptaría [`access`].
pub async fn accessible_ids<'a>(
    state: &'a AppState,
    principal: &Principal,
    capability: Capability,
) -> AppResult<Vec<&'a str>> {
    let levels = levels(state, principal).await?;
    Ok(state
        .shares
        .all()
        .iter()
        .filter(|share| {
            let level = levels.get(&share.id).copied().unwrap_or(Level::None);
            state.shares.root(&share.id).is_some()
                && check(principal.role, level, share.read_only, capability).is_ok()
        })
        .map(|share| share.id.as_str())
        .collect())
}

/// Nivel del usuario en cada share en el que tiene uno.
async fn levels(state: &AppState, principal: &Principal) -> AppResult<HashMap<String, Level>> {
    Ok(perms_db::for_user(&state.db, &principal.user_id)
        .await?
        .into_iter()
        .map(|row| (row.share_id, row.level))
        .collect())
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
    let levels = levels(state, principal).await?;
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
