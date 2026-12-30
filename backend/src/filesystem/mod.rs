//! Único acceso a `/shares`: rutas relativas confinadas, symlinks, ocultos,
//! `.discodrilo`, montajes `ro`, rename atómico y PUID/PGID/UMASK.
//! Ver skill `discodrilo-rutas-seguras` y ADR 0020.
//!
//! `path` valida las rutas de los clientes y `root` las resuelve dentro del share
//! con `cap-std`; `mutate` modifica el share, `staging` guarda y publica las subidas,
//! `stats` informa del disco y `location` dice en cuál está cada montaje.

mod location;
pub mod mutate;
pub mod path;
pub mod root;
pub mod staging;
mod stats;

pub use location::{Location, MountTable};
pub use mutate::MoveConflict;
pub use path::{validate_new_name, PathError, SharePath};
pub use root::{Entry, EntryKind, FsError, FsResult, ShareRoot, Step};
pub use stats::Space;

use std::io;
use std::path::Path;

/// Subcarpetas directas de `root` (§4). Se omiten los ocultos (empiezan por `.`,
/// ADR 0007), los elementos del sistema de Windows (si `root` es un disco entero), los
/// nombres que no son UTF-8 y lo que no sea un directorio real, incluidos los symlinks.
pub fn discover_mounts(root: &Path) -> io::Result<Vec<String>> {
    let mut mounts = Vec::new();
    for entry in std::fs::read_dir(root)? {
        let entry = entry?;
        let Ok(name) = entry.file_name().into_string() else {
            tracing::warn!("se omite un montaje con nombre no UTF-8");
            continue;
        };
        if path::is_hidden_name(&name)
            || path::is_system_entry(true, &name)
            || !entry.file_type()?.is_dir()
        {
            continue;
        }
        mounts.push(name);
    }
    mounts.sort();
    Ok(mounts)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discovers_visible_directories_only() {
        let root = tempfile::tempdir().expect("tmp");
        for dir in [
            "peliculas",
            "archivos",
            ".oculto",
            "$RECYCLE.BIN",
            "system volume information",
        ] {
            std::fs::create_dir(root.path().join(dir)).expect("dir");
        }
        std::fs::write(root.path().join("suelto.txt"), b"x").expect("archivo");
        let names = discover_mounts(root.path()).expect("descubre");
        assert_eq!(names, ["archivos", "peliculas"]);
    }

    #[cfg(unix)]
    #[test]
    fn symlinked_directories_are_not_mounts() {
        let root = tempfile::tempdir().expect("tmp");
        let outside = tempfile::tempdir().expect("tmp");
        std::os::unix::fs::symlink(outside.path(), root.path().join("enlace")).expect("symlink");
        assert!(discover_mounts(root.path()).expect("descubre").is_empty());
    }
}
