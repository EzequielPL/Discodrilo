//! Qué carpetas se comparten (RF-13, ADR 0034). Solo admin: ve los montajes de
//! `/shares` con su espacio, los recorre y añade o quita carpetas sin reiniciar.
//!
//! Se comparte un montaje entero o carpetas sueltas de él, nunca una dentro de otra:
//! los permisos y la papelera de una se saltarían con la otra. Quitar una carpeta solo
//! la oculta; sus archivos, permisos y papelera se conservan.

use time::Duration;

use super::{Mount, Registry, Share};
use crate::auth::Principal;
use crate::db::{self, shares as shares_db};
use crate::error::{AppError, AppResult, ErrorCode};
use crate::filesystem::{FsError, FsResult, SharePath, Space};
use crate::permissions::can_manage_users;
use crate::search::fold;
use crate::AppState;

/// Días que quedan como mínimo para restaurar lo que había en la papelera de una
/// carpeta que se vuelve a añadir.
pub const TRASH_GRACE_DAYS: i64 = 7;
/// Subcarpetas que se listan como mucho al elegir una.
pub const MAX_FOLDERS: usize = 1000;

/// Qué se comparte de un montaje.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DiskUse {
    Nothing,
    Folders,
    Whole,
}

/// Montaje de `/shares` («Discos»). Dos montajes del mismo disco del host dan las mismas
/// cifras: no se pueden sumar.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Disk {
    pub name: String,
    pub read_only: bool,
    pub shared: DiskUse,
    pub space: Option<Space>,
}

/// Si se puede añadir una carpeta y, si no, por qué.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FolderStatus {
    Available,
    Added,
    /// Está dentro de una carpeta añadida.
    InsideAdded,
    /// Contiene alguna carpeta añadida.
    ContainsAdded,
    /// El servidor no tiene permiso para leerla.
    Unreadable,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Folder {
    pub name: String,
    pub path: SharePath,
    pub status: FolderStatus,
}

/// Una carpeta de un montaje y sus subcarpetas, por nombre.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FolderListing {
    pub mount: String,
    pub path: SharePath,
    pub status: FolderStatus,
    pub folders: Vec<Folder>,
    /// Hay más de [`MAX_FOLDERS`].
    pub truncated: bool,
}

fn require_admin(principal: &Principal) -> AppResult<()> {
    if can_manage_users(principal.role) {
        Ok(())
    } else {
        Err(AppError::forbidden())
    }
}

/// Shares añadidos, incluidos los ausentes, para la matriz de permisos y «Carpetas».
pub fn list(state: &AppState, principal: &Principal) -> AppResult<Vec<Share>> {
    require_admin(principal)?;
    Ok(state.shares.current().all().cloned().collect())
}

pub async fn disks(state: &AppState, principal: &Principal) -> AppResult<Vec<Disk>> {
    require_admin(principal)?;
    let registry = state.shares.current();
    tokio::task::spawn_blocking(move || {
        let mut disks: Vec<Disk> = registry
            .mounts()
            .iter()
            .map(|mount| Disk {
                name: mount.name.clone(),
                read_only: mount.read_only,
                shared: disk_use(&registry, &mount.name),
                space: mount.root.space(),
            })
            .collect();
        disks.sort_by_cached_key(|disk| (fold(&disk.name), disk.name.clone()));
        disks
    })
    .await
    .map_err(AppError::internal)
}

fn disk_use(registry: &Registry, mount: &str) -> DiskUse {
    let mut shared = DiskUse::Nothing;
    for share in registry.all().filter(|share| share.mount == mount) {
        if share.path.is_root() {
            return DiskUse::Whole;
        }
        shared = DiskUse::Folders;
    }
    shared
}

/// Subcarpetas de una carpeta de un montaje. Solo carpetas reales y visibles: ni
/// symlinks, ni ocultas, ni las del sistema de Windows.
pub async fn folders(
    state: &AppState,
    principal: &Principal,
    mount: &str,
    path: &str,
) -> AppResult<FolderListing> {
    require_admin(principal)?;
    let path = SharePath::parse(path)?;
    let registry = state.shares.current();
    let mount = find_mount(&registry, mount)?.clone();
    tokio::task::spawn_blocking(move || list_folders(&registry, &mount, path))
        .await
        .map_err(AppError::internal)?
        .map_err(folder_error)
}

fn list_folders(registry: &Registry, mount: &Mount, path: SharePath) -> FsResult<FolderListing> {
    let folder = mount.open_folder(&path)?;
    // `child` rechaza las ocultas y las del sistema de Windows.
    let mut children: Vec<(String, SharePath)> = folder
        .folder_names()?
        .into_iter()
        .filter_map(|name| path.child(&name).ok().map(|child| (name, child)))
        .collect();
    children.sort_by_cached_key(|(name, _)| (fold(name), name.clone()));
    let truncated = children.len() > MAX_FOLDERS;
    children.truncate(MAX_FOLDERS);
    let folders = children
        .into_iter()
        .map(|(name, path)| {
            let status = match status(registry, &mount.name, &path) {
                FolderStatus::Available if !folder.can_read_folder(&name) => {
                    FolderStatus::Unreadable
                }
                status => status,
            };
            Folder { name, path, status }
        })
        .collect();
    Ok(FolderListing {
        status: status(registry, &mount.name, &path),
        mount: mount.name.clone(),
        path,
        folders,
        truncated,
    })
}

/// Añade una carpeta (o un montaje entero, con la ruta vacía). Si ya se compartió,
/// recupera sus permisos y su papelera. También vuelve a abrir una añadida que no estaba
/// disponible.
pub async fn add(
    state: &AppState,
    principal: &Principal,
    mount: &str,
    path: &str,
) -> AppResult<Share> {
    require_admin(principal)?;
    let path = SharePath::parse(path)?;
    let (state, mount, by) = (state.clone(), mount.to_owned(), principal.username.clone());
    // En una tarea propia: si el cliente se va a mitad, la base de datos y el registro
    // no pueden quedar distintos.
    tokio::spawn(async move {
        let _turn = state.shares.lock_changes().await;
        let registry = state.shares.current();
        let mount = find_mount(&registry, &mount)?.clone();
        let refused = match status(&registry, &mount.name, &path) {
            FolderStatus::Added => Some("Esta carpeta ya está añadida."),
            FolderStatus::InsideAdded => Some("Esta carpeta está dentro de otra ya añadida."),
            FolderStatus::ContainsAdded => {
                Some("Esta carpeta contiene otra ya añadida. Quita esa primero.")
            }
            FolderStatus::Available | FolderStatus::Unreadable => None,
        };
        if let Some(message) = refused {
            return Err(AppError::conflict(message));
        }
        let opened = {
            let (mount, path) = (mount.clone(), path.clone());
            tokio::task::spawn_blocking(move || {
                let folder = mount.open_folder(&path)?;
                // Se puede abrir sin permiso para leerla.
                folder.folder_names()?;
                Ok(folder)
            })
            .await
            .map_err(AppError::internal)?
            .map_err(folder_error)?
        };
        let now = state.clock.now();
        let row = shares_db::add(
            &state.db,
            &Share::key(&mount.name, &path),
            &db::timestamp(now),
            &db::timestamp(now + Duration::days(TRASH_GRACE_DAYS)),
        )
        .await?;
        let id = row.id.clone();
        let registry = registry.with_added(row, &mount.name, path, opened);
        let share = registry.get(&id).cloned().ok_or_else(AppError::not_found)?;
        state.shares.replace(registry);
        tracing::info!(%by, share = %share.name, "carpeta añadida");
        Ok(share)
    })
    .await
    .map_err(AppError::internal)?
}

/// Deja de compartir una carpeta. No borra archivos, permisos ni papelera.
pub async fn remove(state: &AppState, principal: &Principal, share_id: &str) -> AppResult<()> {
    require_admin(principal)?;
    let (state, id, by) = (
        state.clone(),
        share_id.to_owned(),
        principal.username.clone(),
    );
    tokio::spawn(async move {
        let _turn = state.shares.lock_changes().await;
        let registry = state.shares.current();
        let share = registry.get(&id).ok_or_else(AppError::not_found)?;
        shares_db::remove(&state.db, &id).await?;
        state.shares.replace(registry.with_removed(&id));
        tracing::info!(%by, share = %share.name, "carpeta quitada");
        Ok(())
    })
    .await
    .map_err(AppError::internal)?
}

fn find_mount<'a>(registry: &'a Registry, name: &str) -> AppResult<&'a Mount> {
    registry
        .mount(name)
        .ok_or_else(|| AppError::new(ErrorCode::NotFound, "Ese disco no está montado."))
}

/// Relación de una carpeta con las añadidas de su montaje. Se comparan componentes
/// enteros: «Foto» no contiene «Fotos».
fn status(registry: &Registry, mount: &str, path: &SharePath) -> FolderStatus {
    let mut status = FolderStatus::Available;
    for share in registry.all().filter(|share| share.mount == mount) {
        let added = share.path.components();
        if added == path.components() {
            // Si no estaba disponible, añadirla otra vez la vuelve a abrir.
            if share.available {
                return FolderStatus::Added;
            }
        } else if path.components().starts_with(added) {
            return FolderStatus::InsideAdded;
        } else if added.starts_with(path.components()) {
            status = FolderStatus::ContainsAdded;
        }
    }
    status
}

fn folder_error(error: FsError) -> AppError {
    match error {
        FsError::NotFound | FsError::NotADirectory => {
            AppError::new(ErrorCode::NotFound, "Esta carpeta ya no existe.")
        }
        FsError::Forbidden => AppError::new(
            ErrorCode::Forbidden,
            "El servidor no tiene permiso para leer esta carpeta.",
        ),
        error => error.into(),
    }
}
