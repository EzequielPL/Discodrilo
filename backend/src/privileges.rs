//! Preparación del proceso antes de crear el runtime (ADR 0002, ADR 0023): aplica
//! `UMASK`, crea `/data/update` y, si arranca como root, le da `PUID:PGID` y abandona los
//! privilegios. Se ejecuta con un solo hilo para que el cambio afecte a todo el
//! proceso.

use std::io;

use crate::config::Config;

#[cfg(target_os = "linux")]
pub fn prepare(config: &Config) -> io::Result<()> {
    use std::os::unix::fs::lchown;

    use nix::sys::stat::{umask, Mode};
    use nix::unistd::{chown, geteuid, setgid, setgroups, setuid, Gid, Uid};

    #[allow(clippy::unnecessary_cast)]
    umask(Mode::from_bits_truncate(config.umask as nix::libc::mode_t));
    let update_dir = config.data_dir.join(crate::updates::installer::DIR);
    std::fs::create_dir_all(&update_dir)?;

    if !geteuid().is_root() {
        tracing::info!("sin privilegios de root: se conserva el usuario actual");
        return Ok(());
    }
    let (uid, gid) = (Uid::from_raw(config.puid), Gid::from_raw(config.pgid));
    // `/data` y la base de datos existente pasan a PUID:PGID para poder abrirlas
    // después de abandonar los privilegios.
    chown(&config.data_dir, Some(uid), Some(gid))?;
    for entry in std::fs::read_dir(&config.data_dir)? {
        let path = entry?.path();
        let is_db = path
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.starts_with(crate::db::DATABASE_FILE));
        if is_db {
            chown(&path, Some(uid), Some(gid))?;
        }
    }
    // Las señales del script de actualización (ADR 0031). Sin seguir enlaces: esta
    // carpeta la escribe el proceso ya sin privilegios.
    lchown(&update_dir, Some(config.puid), Some(config.pgid))?;
    for entry in std::fs::read_dir(&update_dir)? {
        lchown(entry?.path(), Some(config.puid), Some(config.pgid))?;
    }
    if uid.is_root() {
        tracing::warn!("PUID=0: Discodrilo seguirá ejecutándose como root");
        return Ok(());
    }
    setgroups(&[gid])?;
    setgid(gid)?;
    setuid(uid)?;
    if setuid(Uid::from_raw(0)).is_ok() {
        return Err(io::Error::other(
            "no se pudieron abandonar los privilegios de root",
        ));
    }
    tracing::info!(
        puid = config.puid,
        pgid = config.pgid,
        "privilegios abandonados"
    );
    Ok(())
}

/// Fuera de Linux (desarrollo local) solo se crea el directorio de datos.
#[cfg(not(target_os = "linux"))]
pub fn prepare(config: &Config) -> io::Result<()> {
    std::fs::create_dir_all(config.data_dir.join(crate::updates::installer::DIR))
}
