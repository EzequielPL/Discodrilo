//! Solo lectura y espacio del disco de una carpeta ya abierta. Se pregunta por el
//! descriptor, no por la ruta: así vale igual para un montaje que para una carpeta suya.

use cap_std::fs::Dir;

/// Espacio de un disco en bytes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Space {
    pub total: u64,
    pub used: u64,
    /// Lo que puede ocupar el servidor: puede ser menos que `total - used`, porque
    /// algunos sistemas reservan una parte.
    pub free: u64,
}

#[cfg(unix)]
pub(super) use unix::{read_only, space};

#[cfg(unix)]
mod unix {
    use nix::sys::statvfs::{fstatvfs, FsFlags};

    use super::{Dir, Space};

    pub fn read_only(dir: &Dir) -> bool {
        fstatvfs(dir).is_ok_and(|s| s.flags().contains(FsFlags::ST_RDONLY))
    }

    // Los tipos de `statvfs` son u64 en Linux pero u32 en otros Unix.
    #[allow(clippy::useless_conversion)]
    pub fn space(dir: &Dir) -> Option<Space> {
        let s = fstatvfs(dir).ok()?;
        let fragment = u64::from(s.fragment_size());
        let bytes = |blocks: u64| blocks.checked_mul(fragment);
        let blocks = u64::from(s.blocks());
        Some(Space {
            total: bytes(blocks)?,
            used: bytes(blocks.saturating_sub(u64::from(s.blocks_free())))?,
            free: bytes(u64::from(s.blocks_available()))?,
        })
    }
}

/// Solo desarrollo local: sin `statvfs`, se usa el atributo de solo lectura.
#[cfg(not(unix))]
pub(super) fn read_only(dir: &Dir) -> bool {
    dir.dir_metadata().is_ok_and(|m| m.permissions().readonly())
}

#[cfg(not(unix))]
pub(super) fn space(_dir: &Dir) -> Option<Space> {
    None
}
