//! Gestión de archivos (RF-7, ADR 0025): crear carpetas, renombrar, mover y borrado
//! definitivo directo (solo admin, ADR 0025 §5). Las operaciones múltiples devuelven
//! un resultado por elemento, sin atomicidad entre elementos (ADR 0011).

use std::collections::HashSet;

use super::access;
use crate::auth::Principal;
use crate::error::{AppError, AppResult};
use crate::filesystem::{Entry, EntryKind, FsError, SharePath};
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
    let new_name = new_name.to_owned();
    access
        .run(move |root| {
            let renamed = root.rename(&path, &new_name)?;
            root.describe(&renamed)
        })
        .await
}

/// Mueve varios elementos a `destination`, que debe ser una carpeta del mismo share.
/// Devuelve la ruta nueva de cada uno.
pub async fn move_items(
    state: &AppState,
    principal: &Principal,
    share_id: &str,
    paths: &[String],
    destination: &str,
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
            Ok(path) => {
                let destination = destination.clone();
                access
                    .run(move |root| root.move_to(&path, &destination))
                    .await
                    .map(|moved| moved.to_string())
            }
            Err(error) => Err(error),
        };
        outcomes.push(ItemOutcome {
            path: raw.clone(),
            result,
        });
    }
    Ok(outcomes)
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
            Ok(path) => access.run(move |root| root.delete_permanently(&path)).await,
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
