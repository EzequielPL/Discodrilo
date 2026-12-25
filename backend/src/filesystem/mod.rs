//! Único acceso a `/shares`: rutas relativas confinadas, symlinks, ocultos,
//! `.discodrilo`, montajes `ro`, rename atómico y PUID/PGID/UMASK.
//! Ver skill `discodrilo-rutas-seguras` y ADR 0020.
//!
//! `path` valida las rutas de los clientes y `root` las resuelve dentro del share
//! con `cap-std`; `mutate` modifica el share y `staging` guarda y publica las
//! subidas.

pub mod mutate;
pub mod path;
pub mod root;
pub mod staging;

pub use path::{validate_new_name, PathError, SharePath};
pub use root::{Entry, EntryKind, FsError, FsResult, ShareRoot};

use std::io;
use std::path::Path;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DiscoveredShare {
    pub name: String,
    pub read_only: bool,
}

/// Abre la raíz confinada de un share descubierto.
pub fn open_share(root: &Path, share_name: &str) -> io::Result<ShareRoot> {
    ShareRoot::open(&root.join(share_name))
}

/// Subcarpetas directas de `root` (§4). Se omiten los ocultos (empiezan por `.`,
/// ADR 0007), los elementos del sistema de Windows (si `root` es un disco entero), los
/// nombres que no son UTF-8 y lo que no sea un directorio real, incluidos los symlinks.
pub fn discover_shares(root: &Path) -> io::Result<Vec<DiscoveredShare>> {
    let mut shares = Vec::new();
    for entry in std::fs::read_dir(root)? {
        let entry = entry?;
        let Ok(name) = entry.file_name().into_string() else {
            tracing::warn!("se omite un share con nombre no UTF-8");
            continue;
        };
        if path::is_hidden_name(&name)
            || path::is_system_entry(true, &name)
            || !entry.file_type()?.is_dir()
        {
            continue;
        }
        let read_only = mount_is_read_only(&entry.path());
        shares.push(DiscoveredShare { name, read_only });
    }
    shares.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(shares)
}

/// Espacio libre del share en bytes, si el sistema lo informa.
pub fn free_space(root: &Path, share_name: &str) -> Option<u64> {
    stats::free_space(&root.join(share_name))
}

fn mount_is_read_only(path: &Path) -> bool {
    stats::read_only(path)
}

#[cfg(unix)]
mod stats {
    use std::path::Path;

    use nix::sys::statvfs::{statvfs, FsFlags};

    pub fn read_only(path: &Path) -> bool {
        statvfs(path).is_ok_and(|s| s.flags().contains(FsFlags::ST_RDONLY))
    }

    // Los tipos de `statvfs` son u64 en Linux pero u32 en otros Unix.
    #[allow(clippy::useless_conversion)]
    pub fn free_space(path: &Path) -> Option<u64> {
        let s = statvfs(path).ok()?;
        u64::from(s.blocks_available()).checked_mul(u64::from(s.fragment_size()))
    }
}

#[cfg(not(unix))]
mod stats {
    use std::path::Path;

    /// Solo desarrollo local: sin `statvfs`, se usa el atributo de solo lectura.
    pub fn read_only(path: &Path) -> bool {
        std::fs::metadata(path).is_ok_and(|m| m.permissions().readonly())
    }

    pub fn free_space(_path: &Path) -> Option<u64> {
        None
    }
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
        let names: Vec<_> = discover_shares(root.path())
            .expect("descubre")
            .into_iter()
            .map(|s| s.name)
            .collect();
        assert_eq!(names, ["archivos", "peliculas"]);
    }

    #[cfg(unix)]
    #[test]
    fn symlinked_directories_are_not_shares() {
        let root = tempfile::tempdir().expect("tmp");
        let outside = tempfile::tempdir().expect("tmp");
        std::os::unix::fs::symlink(outside.path(), root.path().join("enlace")).expect("symlink");
        assert!(discover_shares(root.path()).expect("descubre").is_empty());
    }
}
