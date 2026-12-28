//! Gestión de archivos (RF-7, ADR 0025): crear carpetas, renombrar, mover y borrado
//! definitivo directo (solo admin, ADR 0025 §5). Las operaciones múltiples devuelven
//! un resultado por elemento, sin atomicidad entre elementos (ADR 0011).

use std::collections::HashSet;

use super::{access, ShareAccess};
use crate::auth::Principal;
use crate::error::{AppError, AppResult};
use crate::filesystem::{Entry, EntryKind, FsError, Location, MoveConflict, SharePath};
use crate::permissions::Capability;
use crate::AppState;

/// Máximo de elementos por operación múltiple.
pub const MAX_BATCH_PATHS: usize = 1000;

/// Resultado de un elemento de una operación múltiple, en el orden pedido.
#[derive(Debug, Clone)]
pub struct ItemOutcome<T> {
    /// Ruta tal como la envió el cliente.
    pub path: String,
    pub result: AppResult<T>,
}

/// Valida la lista de una operación múltiple: entre 1 y 1000 rutas, sin repetidas.
pub fn validate_batch(paths: &[String]) -> AppResult<()> {
    if paths.is_empty() || paths.len() > MAX_BATCH_PATHS {
        return Err(AppError::invalid("Selecciona entre 1 y 1000 elementos."));
    }
    let mut seen = HashSet::with_capacity(paths.len());
    if !paths.iter().all(|p| seen.insert(p.as_str())) {
        return Err(AppError::invalid("La selección tiene rutas repetidas."));
    }
    Ok(())
}

/// Ruta de un elemento sobre el que se actúa: nunca la raíz del share.
pub(crate) fn item_path(raw: &str) -> AppResult<SharePath> {
    let path = SharePath::parse(raw)?;
    if path.is_root() {
        return Err(AppError::invalid(
            "No se puede actuar sobre la raíz de la carpeta compartida.",
        ));
    }
    Ok(path)
}

/// Rechaza cambiar de sitio o borrar una carpeta que también se comparte por separado, o
/// que contiene una: quien la tiene la perdería. Antes hay que quitarla (ADR 0034 §12).
pub(crate) async fn ensure_not_shared(
    state: &AppState,
    access: &ShareAccess,
    path: &SharePath,
) -> AppResult<()> {
    let base = access.share.location.clone();
    let nested: Vec<(Location, String)> = state
        .shares
        .current()
        .all()
        .filter(|share| share.available)
        .filter_map(|share| {
            let name = share.location.inside(&base)?.last()?.clone();
            Some((share.location.clone(), name))
        })
        .collect();
    if nested.is_empty() {
        return Ok(());
    }
    let path = path.clone();
    let found = access
        .run(move |root| {
            let real = root.real_path(&path)?;
            let folded = base.join(&real).folded();
            if !nested
                .iter()
                .any(|(shared, _)| shared.folded().inside(&folded).is_some())
            {
                return Ok(None);
            }
            // Puede ser la misma con otras mayúsculas, u otra carpeta distinta.
            let item = base.join(&root.exact_path(&real)?);
            Ok(nested
                .into_iter()
                .find(|(shared, _)| shared.inside(&item).is_some())
                .map(|(shared, name)| (shared == item, name)))
        })
        .await?;
    match found {
        None => Ok(()),
        Some((true, _)) => Err(AppError::conflict(
            "Esta carpeta también se comparte por separado. Antes, un administrador tiene \
             que quitarla en Ajustes › Discos y carpetas.",
        )),
        Some((false, name)) => Err(AppError::conflict(format!(
            "Contiene «{name}», que también se comparte por separado. Antes, un \
             administrador tiene que quitar esa carpeta en Ajustes › Discos y carpetas."
        ))),
    }
}

/// Crea la carpeta `name` dentro de `parent` (`""` es la raíz).
pub async fn create_folder(
    state: &AppState,
    principal: &Principal,
    share_id: &str,
    parent: &str,
    name: &str,
) -> AppResult<Entry> {
    let access = access(state, principal, share_id, Capability::Modify).await?;
    let parent = SharePath::parse(parent)?;
    let name = name.to_owned();
    access
        .run(move |root| root.create_dir(&parent, &name))
        .await
}

/// Renombra un elemento dentro de su carpeta y devuelve su descripción nueva.
pub async fn rename(
    state: &AppState,
    principal: &Principal,
    share_id: &str,
    path: &str,
    new_name: &str,
) -> AppResult<Entry> {
    let access = access(state, principal, share_id, Capability::Modify).await?;
    let path = item_path(path)?;
    ensure_not_shared(state, &access, &path).await?;
    let new_name = new_name.to_owned();
    access
        .run(move |root| {
            let renamed = root.rename(&path, &new_name)?;
            root.describe(&renamed)
        })
        .await
}

/// Mueve varios elementos a `destination`, que debe ser una carpeta del mismo share.
/// Devuelve la ruta nueva de cada uno; con [`MoveConflict::Rename`] puede cambiar el nombre.
pub async fn move_items(
    state: &AppState,
    principal: &Principal,
    share_id: &str,
    paths: &[String],
    destination: &str,
    on_conflict: MoveConflict,
) -> AppResult<Vec<ItemOutcome<String>>> {
    let access = access(state, principal, share_id, Capability::Modify).await?;
    validate_batch(paths)?;
    let destination = SharePath::parse(destination)?;
    let target = destination.clone();
    access
        .run(move |root| match root.entry(&target)?.kind {
            EntryKind::Dir => Ok(()),
            _ => Err(FsError::NotADirectory),
        })
        .await?;
    let mut outcomes = Vec::with_capacity(paths.len());
    for raw in paths {
        let result = match item_path(raw) {
            Ok(path) => move_one(state, &access, path, destination.clone(), on_conflict).await,
            Err(error) => Err(error),
        };
        outcomes.push(ItemOutcome {
            path: raw.clone(),
            result,
        });
    }
    Ok(outcomes)
}

async fn move_one(
    state: &AppState,
    access: &ShareAccess,
    path: SharePath,
    destination: SharePath,
    on_conflict: MoveConflict,
) -> AppResult<String> {
    ensure_not_shared(state, access, &path).await?;
    let moved = access
        .run(move |root| root.move_to(&path, &destination, on_conflict))
        .await?;
    Ok(moved.to_string())
}

/// Borra definitivamente varios elementos sin pasar por la papelera (solo admin,
/// ADR 0025 §5). Un symlink se borra como enlace.
pub async fn delete_permanently(
    state: &AppState,
    principal: &Principal,
    share_id: &str,
    paths: &[String],
) -> AppResult<Vec<ItemOutcome<()>>> {
    let access = access(state, principal, share_id, Capability::Purge).await?;
    validate_batch(paths)?;
    let mut outcomes = Vec::with_capacity(paths.len());
    for raw in paths {
        let result = match item_path(raw) {
            Ok(path) => delete_one(state, &access, path).await,
            Err(error) => Err(error),
        };
        if result.is_ok() {
            tracing::info!(share = %access.share.name, user = %principal.username, "elemento borrado definitivamente");
        }
        outcomes.push(ItemOutcome {
            path: raw.clone(),
            result,
        });
    }
    Ok(outcomes)
}

async fn delete_one(state: &AppState, access: &ShareAccess, path: SharePath) -> AppResult<()> {
    ensure_not_shared(state, access, &path).await?;
    access.run(move |root| root.delete_permanently(&path)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn batches_need_between_one_and_a_thousand_unique_paths() {
        assert!(validate_batch(&[]).is_err());
        assert!(validate_batch(&["a".into(), "a".into()]).is_err());
        assert!(validate_batch(&["a".into(), "b".into()]).is_ok());
        let many: Vec<String> = (0..=MAX_BATCH_PATHS).map(|i| i.to_string()).collect();
        assert!(validate_batch(&many).is_err());
        assert!(validate_batch(&many[..MAX_BATCH_PATHS]).is_ok());
    }

    #[test]
    fn the_root_is_not_an_item() {
        assert!(item_path("").is_err());
        assert!(item_path("a/b").is_ok());
        assert!(item_path("../a").is_err());
    }
}
