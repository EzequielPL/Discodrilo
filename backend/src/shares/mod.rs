//! Carpetas compartidas: acceso autorizado, listado para cada usuario y espacio libre.
//! `registry` conoce los montajes de `/shares` y qué carpetas se comparten; `admin` las
//! añade y las quita (ADR 0034).

pub mod admin;
pub mod browse;
pub mod manage;
pub mod registry;

use std::collections::HashMap;
use std::sync::Arc;

use crate::auth::Principal;
use crate::db::permissions as perms_db;
use crate::error::{AppError, AppResult, ErrorCode};
use crate::filesystem::{FsResult, ShareRoot, Space};
use crate::permissions::{check, Capability, Denial, Level, Role};
use crate::AppState;

pub use registry::{Mount, Registry, Share, ShareKind, SharedRegistry};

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

    /// Espacio del disco de la carpeta, si el sistema lo informa.
    pub async fn space(&self) -> AppResult<Option<Space>> {
        self.run(|root| Ok(root.space())).await
    }
}

/// Autoriza `capability` sobre un share. Los permisos se leen en cada llamada.
/// Id inexistente o carpeta quitada → 404; sin permiso → 403 (ADR 0014); `ro` → `SHARE_READ_ONLY`;
/// conocido pero no montado → 503 `SHARE_UNAVAILABLE`.
pub async fn access(
    state: &AppState,
    principal: &Principal,
    share_id: &str,
    capability: Capability,
) -> AppResult<ShareAccess> {
    let registry = state.shares.current();
    let share = registry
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
    let root = registry.root(share_id).ok_or_else(|| {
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
pub async fn accessible_ids(
    state: &AppState,
    principal: &Principal,
    capability: Capability,
) -> AppResult<Vec<String>> {
    let levels = levels(state, principal).await?;
    let registry = state.shares.current();
    Ok(registry
        .all()
        .filter(|share| {
            let level = levels.get(&share.id).copied().unwrap_or(Level::None);
            registry.root(&share.id).is_some()
                && check(principal.role, level, share.read_only, capability).is_ok()
        })
        .map(|share| share.id.clone())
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
    pub kind: ShareKind,
    /// Nivel efectivo (`view` o `edit`; el admin siempre `edit`).
    pub access: Level,
    pub read_only: bool,
    pub free_bytes: Option<u64>,
    /// Solo de un disco: el de una carpeta no dice cuánto ocupa ella.
    pub total_bytes: Option<u64>,
    /// Queda poco en su disco. Se dice también de una carpeta, sin dar el tamaño.
    pub low_space: bool,
    /// Montaje del disco en el que está. `None` si es un disco o no se sabe.
    pub disk: Option<String>,
    pub inside: Option<Inside>,
}

/// El share más amplio de los que ve el usuario y contienen a otro, y la ruta de este
/// dentro. Por los dos se llega a los mismos archivos.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Inside {
    pub share_id: String,
    pub path: String,
}

/// Shares montados a los que el usuario tiene acceso (RF-3: solo ve esos).
pub async fn list_for(state: &AppState, principal: &Principal) -> AppResult<Vec<VisibleShare>> {
    let levels = levels(state, principal).await?;
    let registry = state.shares.current();
    let level_of = |share: &Share| levels.get(&share.id).copied().unwrap_or(Level::None);
    let sees = |share: &Share| {
        share.available
            && check(
                principal.role,
                level_of(share),
                share.read_only,
                Capability::See,
            )
            .is_ok()
    };
    let mut visible = Vec::new();
    for share in registry.all().filter(|share| sees(share)) {
        let access = match principal.role {
            Role::Admin => Level::Edit,
            Role::User => level_of(share),
        };
        let Some(root) = registry.root(&share.id) else {
            continue;
        };
        let space = tokio::task::spawn_blocking(move || root.space())
            .await
            .map_err(AppError::internal)?;
        // Solo se nombra lo que el usuario ya ve.
        let inside = registry
            .containing(share)
            .into_iter()
            .find(|(outer, _)| sees(outer))
            .map(|(outer, path)| Inside {
                share_id: outer.id.clone(),
                path: path.join("/"),
            });
        visible.push(VisibleShare {
            id: share.id.clone(),
            name: share.name.clone(),
            kind: share.kind(),
            access,
            read_only: share.read_only,
            free_bytes: space.map(|space| space.free),
            total_bytes: space
                .filter(|_| share.kind() == ShareKind::Disk)
                .map(|space| space.total),
            low_space: space.is_some_and(|space| space.is_low()),
            disk: registry
                .disk_of(&share.location, &share.mount)
                .map(|disk| disk.name.clone()),
            inside,
        });
    }
    Ok(visible)
}
