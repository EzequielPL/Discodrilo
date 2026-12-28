//! Staging de subidas en `<share>/.discodrilo/uploads` y publicación atómica
//! (RF-5, ADR 0026).
//!
//! Reglas (skill `discodrilo-rutas-seguras`):
//! - El staging se abre sin seguir symlinks y el nombre lo genera el servidor.
//! - El nombre final nunca aparece con contenido parcial: se publica con un
//!   `rename` dentro del share. «Fallar» y «renombrar» usan `RENAME_NOREPLACE`
//!   (con la comprobación previa donde no existe); «reemplazar» hace un `rename`
//!   normal **solo** si el destino es un archivo regular.
//! - Los padres que faltan se crean sin seguir symlinks; las carpetas existentes se
//!   fusionan y un padre que no es una carpeta real es un conflicto.
//! - Los archivos heredan PUID/PGID y el `UMASK` del proceso (no hay `chown`).

use std::ffi::OsStr;
use std::io::{Seek, SeekFrom};
use std::path::Path;
use std::time::SystemTime;

use cap_fs_ext::{DirExt, FollowSymlinks, OpenOptionsFollowExt};
use cap_std::fs::{Dir, OpenOptions};
use time::OffsetDateTime;
use tokio::io::AsyncWriteExt;

use super::mutate::{
    check_not_reserved, numbered_name, open_or_create_dir, remove_nofollow, rename_noreplace,
    INTERNAL_DIR,
};
use super::path::{SharePath, MAX_COMPONENT_BYTES};
use super::root::{FsError, FsResult, ShareRoot};

/// Carpeta de staging dentro de [`INTERNAL_DIR`] (RF-5).
pub const UPLOADS_DIR: &str = "uploads";
/// Intentos máximos de nombre libre con la política «renombrar».
const MAX_RENAME_ATTEMPTS: u32 = 1000;
/// Reintentos de «reemplazar» si el destino cambia entre la comprobación y el
/// `rename`.
const MAX_REPLACE_ATTEMPTS: u32 = 3;

/// Qué hacer si el nombre final ya existe al publicar.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PublishPolicy {
    Fail,
    Replace,
    Rename,
}

/// Qué hacer con las carpetas padre del destino al publicar.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Parents {
    /// Se crean las que falten (subidas tus, ADR 0026 §3).
    Create,
    /// Deben existir; si no → `NotFound` (`write_file`, ADR 0028 §4).
    MustExist,
}

/// Motivo por el que no se pudo publicar (la subida conserva el staging).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PublishConflict {
    /// Existe un archivo con ese nombre (se puede reemplazar o renombrar).
    Exists,
    /// Hay una carpeta o un symlink con ese nombre: no se reemplaza (ADR 0026 §5).
    IsDirectory,
    /// Un componente de la carpeta destino existe y no es una carpeta real.
    ParentOccupied,
    /// Ningún nombre libre cabe en 255 bytes (ADR 0026 §4).
    NameTooLong,
}

/// Resultado de una publicación.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Published {
    /// Publicado con esta ruta (difiere de la pedida si se renombró).
    Done(SharePath),
    Conflict(PublishConflict),
}

/// Archivo que ya ocupa un destino, para compararlo con el que se sube.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TargetFile {
    pub size: u64,
    pub modified: Option<OffsetDateTime>,
}

/// Estado del destino de una subida, sin seguir symlinks (plan de subida).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TargetState {
    /// No existe (los padres que falten se crearán).
    Free,
    /// Existe un archivo regular con ese nombre.
    File(TargetFile),
    /// Es una carpeta, un symlink u otra cosa, o un padre no es una carpeta real.
    Blocked,
}

/// Resultado de abrir el staging en el offset confirmado.
#[derive(Debug)]
pub enum Staging {
    /// Listo para escribir a partir del offset.
    Ready(StagingFile),
    /// El staging es más corto que el offset confirmado (lleva este tamaño).
    Short(u64),
}

/// Staging abierto para añadir bytes. Escribe en streaming fuera del executor
/// (`tokio::fs`), confirma con `fsync` y, si algo falla, vuelve al offset
/// confirmado.
#[derive(Debug)]
pub struct StagingFile {
    file: tokio::fs::File,
    confirmed: u64,
}

impl StagingFile {
    pub async fn write(&mut self, data: &[u8]) -> FsResult<()> {
        Ok(self.file.write_all(data).await?)
    }

    /// Vuelca y hace `fsync`: a partir de aquí los bytes están persistidos.
    pub async fn commit(&mut self) -> FsResult<()> {
        self.file.flush().await?;
        Ok(self.file.sync_all().await?)
    }

    /// Descarta lo escrito desde el offset confirmado.
    pub async fn rollback(mut self) -> FsResult<()> {
        // El error de escritura pendiente (p. ej. disco lleno) ya se ha informado.
        let _ = self.file.flush().await;
        self.file.set_len(self.confirmed).await?;
        Ok(self.file.sync_all().await?)
    }
}

impl ShareRoot {
    /// Abre (creándola si hace falta) la carpeta de staging, sin seguir symlinks.
    fn uploads_dir(&self) -> FsResult<Dir> {
        let root = self.open_dir_nofollow(Path::new("."))?;
        let internal = open_or_create_dir(&root, INTERNAL_DIR)?;
        open_or_create_dir(&internal, UPLOADS_DIR)
    }

    /// Abre la carpeta de staging sin crearla; `None` si no existe.
    fn existing_uploads_dir(&self) -> FsResult<Option<Dir>> {
        let root = self.open_dir_nofollow(Path::new("."))?;
        let internal = match root.open_dir_nofollow(INTERNAL_DIR) {
            Ok(dir) => dir,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(error.into()),
        };
        match internal.open_dir_nofollow(UPLOADS_DIR) {
            Ok(dir) => Ok(Some(dir)),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(error.into()),
        }
    }

    /// ¿Existe la carpeta de staging? No la crea (conciliación al arrancar).
    pub fn uploads_dir_exists(&self) -> FsResult<bool> {
        Ok(self.existing_uploads_dir()?.is_some())
    }

    /// Crea un staging vacío con el nombre `name` (generado por el servidor). Falla
    /// si ya existe.
    pub fn create_staging(&self, name: &str) -> FsResult<()> {
        let dir = self.uploads_dir()?;
        let mut options = OpenOptions::new();
        options
            .write(true)
            .create_new(true)
            .follow(FollowSymlinks::No);
        dir.open_with(name, &options)?;
        Ok(())
    }

    /// Abre el staging para escribir a partir de `offset`. Lo que haya más allá del
    /// offset (un `PATCH` cortado antes de truncar) se descarta.
    pub fn open_staging(&self, name: &str, offset: u64) -> FsResult<Staging> {
        let dir = self.existing_uploads_dir()?.ok_or(FsError::NotFound)?;
        if !dir.symlink_metadata(name)?.is_file() {
            return Err(FsError::Forbidden);
        }
        let mut options = OpenOptions::new();
        options.write(true).follow(FollowSymlinks::No);
        let mut file = dir.open_with(name, &options)?.into_std();
        let len = file.metadata()?.len();
        if len < offset {
            return Ok(Staging::Short(len));
        }
        if len > offset {
            file.set_len(offset)?;
        }
        file.seek(SeekFrom::Start(offset))?;
        Ok(Staging::Ready(StagingFile {
            file: tokio::fs::File::from_std(file),
            confirmed: offset,
        }))
    }

    /// Tamaño del staging; `None` si no existe.
    pub fn staging_len(&self, name: &str) -> FsResult<Option<u64>> {
        let Some(dir) = self.existing_uploads_dir()? else {
            return Ok(None);
        };
        match dir.symlink_metadata(name) {
            Ok(metadata) if metadata.is_file() => Ok(Some(metadata.len())),
            Ok(_) => Err(FsError::Forbidden),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(error.into()),
        }
    }

    /// Recorta el staging a `len` bytes y lo persiste.
    pub fn truncate_staging(&self, name: &str, len: u64) -> FsResult<()> {
        let dir = self.existing_uploads_dir()?.ok_or(FsError::NotFound)?;
        if !dir.symlink_metadata(name)?.is_file() {
            return Err(FsError::Forbidden);
        }
        let mut options = OpenOptions::new();
        options.write(true).follow(FollowSymlinks::No);
        let file = dir.open_with(name, &options)?;
        file.set_len(len)?;
        file.sync_all()?;
        Ok(())
    }

    /// Borra un staging. Que ya no exista no es un error.
    pub fn remove_staging(&self, name: &str) -> FsResult<()> {
        let Some(dir) = self.existing_uploads_dir()? else {
            return Ok(());
        };
        match remove_nofollow(&dir, name) {
            Err(FsError::NotFound) => Ok(()),
            other => other,
        }
    }

    /// Nombres de la carpeta de staging con su fecha de modificación (para borrar
    /// restos sin registro). No crea la carpeta.
    pub fn staging_entries(&self) -> FsResult<Vec<(String, Option<SystemTime>)>> {
        let Some(dir) = self.existing_uploads_dir()? else {
            return Ok(Vec::new());
        };
        let mut entries = Vec::new();
        for item in dir.entries()? {
            let item = item?;
            let Ok(name) = item.file_name().into_string() else {
                continue;
            };
            let modified = dir
                .symlink_metadata(&name)
                .ok()
                .and_then(|m| m.modified().ok())
                .map(cap_std::time::SystemTime::into_std);
            entries.push((name, modified));
        }
        Ok(entries)
    }

    /// Estado del destino `target` sin crear nada ni seguir symlinks.
    pub fn plan_target(&self, target: &SharePath) -> FsResult<TargetState> {
        let (Some(parent), Some(name)) = (target.parent(), target.name()) else {
            return Ok(TargetState::Blocked);
        };
        let mut dir = self.open_dir_nofollow(Path::new("."))?;
        for component in parent.components() {
            dir = match dir.symlink_metadata(component) {
                Ok(metadata) if metadata.is_dir() => dir.open_dir_nofollow(component)?,
                Ok(_) => return Ok(TargetState::Blocked),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                    return Ok(TargetState::Free)
                }
                Err(error) => return Err(error.into()),
            };
        }
        match dir.symlink_metadata(name) {
            Ok(metadata) if metadata.is_file() => Ok(TargetState::File(TargetFile {
                size: metadata.len(),
                modified: metadata
                    .modified()
                    .ok()
                    .map(|time| OffsetDateTime::from(time.into_std())),
            })),
            Ok(_) => Ok(TargetState::Blocked),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(TargetState::Free),
            Err(error) => Err(error.into()),
        }
    }

    /// Publica el staging `name` en `target` con un `rename` atómico (ADR 0026 §3).
    /// Crea los padres que falten. Un conflicto no es un error: se devuelve y el
    /// staging se conserva.
    pub fn publish_staging(
        &self,
        name: &str,
        target: &SharePath,
        policy: PublishPolicy,
    ) -> FsResult<Published> {
        self.publish(name, target, policy, Parents::Create)
    }

    /// Como [`Self::publish_staging`], pero sin crear carpetas: si la carpeta padre
    /// desapareció desde la comprobación previa → `NotFound` (`write_file`).
    pub fn publish_staging_into_existing(
        &self,
        name: &str,
        target: &SharePath,
        policy: PublishPolicy,
    ) -> FsResult<Published> {
        self.publish(name, target, policy, Parents::MustExist)
    }

    fn publish(
        &self,
        name: &str,
        target: &SharePath,
        policy: PublishPolicy,
        parents: Parents,
    ) -> FsResult<Published> {
        let (Some(parent), Some(file_name)) = (target.parent(), target.name()) else {
            return Err(FsError::Forbidden);
        };
        let uploads = self.existing_uploads_dir()?.ok_or(FsError::NotFound)?;
        if !uploads.symlink_metadata(name)?.is_file() {
            return Err(FsError::Forbidden);
        }
        let dir = match parents {
            Parents::Create => self.ensure_dirs(&parent),
            // Aquí sí se siguen los symlinks internos: el destino puede ser la raíz.
            Parents::MustExist => self.resolve(&parent).and_then(|real| {
                check_not_reserved(&real, file_name)?;
                self.open_dir_nofollow(&real)
            }),
        };
        let dir = match dir {
            Ok(dir) => dir,
            Err(FsError::ParentOccupied | FsError::NotADirectory) => {
                return Ok(Published::Conflict(PublishConflict::ParentOccupied))
            }
            Err(error) => return Err(error),
        };
        let from = OsStr::new(name);
        match policy {
            PublishPolicy::Fail => {
                match rename_noreplace(&uploads, from, &dir, OsStr::new(file_name), false) {
                    Ok(()) => Ok(Published::Done(target.clone())),
                    Err(FsError::AlreadyExists) => {
                        Ok(Published::Conflict(occupant_conflict(&dir, file_name)?))
                    }
                    Err(error) => Err(error),
                }
            }
            PublishPolicy::Replace => {
                for _ in 0..MAX_REPLACE_ATTEMPTS {
                    let existing = match dir.symlink_metadata(file_name) {
                        Ok(metadata) => Some(metadata.is_file()),
                        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
                        Err(error) => return Err(error.into()),
                    };
                    let result = match existing {
                        // Carpeta, symlink u otra cosa: nunca se reemplaza.
                        Some(false) => {
                            return Ok(Published::Conflict(PublishConflict::IsDirectory))
                        }
                        // Archivo regular: `rename` atómico sobre él, sin papelera
                        // (ADR 0008).
                        Some(true) => uploads.rename(from, &dir, file_name).map_err(FsError::from),
                        None => {
                            rename_noreplace(&uploads, from, &dir, OsStr::new(file_name), false)
                        }
                    };
                    match result {
                        Ok(()) => return Ok(Published::Done(target.clone())),
                        // El destino cambió entre la comprobación y el `rename`.
                        Err(FsError::AlreadyExists | FsError::IsADirectory) => continue,
                        Err(error) => return Err(error),
                    }
                }
                Ok(Published::Conflict(occupant_conflict(&dir, file_name)?))
            }
            PublishPolicy::Rename => {
                for attempt in 0..MAX_RENAME_ATTEMPTS {
                    let candidate = numbered_name(file_name, attempt);
                    if candidate.len() > MAX_COMPONENT_BYTES {
                        return Ok(Published::Conflict(PublishConflict::NameTooLong));
                    }
                    match rename_noreplace(&uploads, from, &dir, OsStr::new(&candidate), false) {
                        Ok(()) => return Ok(Published::Done(parent.child(&candidate)?)),
                        Err(FsError::AlreadyExists) => continue,
                        Err(error) => return Err(error),
                    }
                }
                Ok(Published::Conflict(PublishConflict::Exists))
            }
        }
    }
}

/// Qué ocupa el nombre final: un archivo regular (se puede reemplazar) u otra cosa.
fn occupant_conflict(dir: &Dir, name: &str) -> FsResult<PublishConflict> {
    match dir.symlink_metadata(name) {
        Ok(metadata) if !metadata.is_file() => Ok(PublishConflict::IsDirectory),
        Ok(_) => Ok(PublishConflict::Exists),
        // Desapareció a la vez: se informa como ocupado y se puede reintentar.
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(PublishConflict::Exists),
        Err(error) => Err(error.into()),
    }
}

/// ¿Existe `name` en la carpeta de staging? (pruebas unitarias)
#[cfg(test)]
fn staging_exists(root: &ShareRoot, name: &str) -> bool {
    root.existing_uploads_dir()
        .ok()
        .flatten()
        .is_some_and(|dir| super::mutate::exists_nofollow(&dir, name).unwrap_or(false))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> (tempfile::TempDir, ShareRoot) {
        let tmp = tempfile::tempdir().expect("tmp");
        std::fs::create_dir_all(tmp.path().join("docs")).expect("dirs");
        std::fs::write(tmp.path().join("docs/a.txt"), b"viejo").expect("archivo");
        let root = ShareRoot::open(tmp.path()).expect("abre");
        (tmp, root)
    }

    fn path(raw: &str) -> SharePath {
        SharePath::parse(raw).expect("ruta")
    }

    fn staged(root: &ShareRoot, tmp: &tempfile::TempDir, name: &str, bytes: &[u8]) {
        root.create_staging(name).expect("crea");
        std::fs::write(
            tmp.path().join(INTERNAL_DIR).join(UPLOADS_DIR).join(name),
            bytes,
        )
        .expect("escribe");
    }

    #[test]
    fn staging_is_created_once_and_measured() {
        let (_tmp, root) = fixture();
        assert!(!root.uploads_dir_exists().expect("consulta"));
        assert_eq!(root.staging_len("s1").expect("consulta"), None);
        root.create_staging("s1").expect("crea");
        assert!(root.uploads_dir_exists().expect("consulta"));
        assert!(matches!(
            root.create_staging("s1"),
            Err(FsError::AlreadyExists)
        ));
        assert_eq!(root.staging_len("s1").expect("consulta"), Some(0));
        let names: Vec<_> = root
            .staging_entries()
            .expect("lista")
            .into_iter()
            .map(|(n, m)| (n, m.is_some()))
            .collect();
        assert_eq!(names, [("s1".to_owned(), true)]);
        root.remove_staging("s1").expect("borra");
        root.remove_staging("s1")
            .expect("borrar dos veces no falla");
        assert!(!staging_exists(&root, "s1"));
    }

    #[tokio::test]
    async fn writes_commit_and_roll_back_to_the_confirmed_offset() {
        let (tmp, root) = fixture();
        staged(&root, &tmp, "s1", b"");
        let Staging::Ready(mut file) = root.open_staging("s1", 0).expect("abre") else {
            panic!("staging corto");
        };
        file.write(b"hola ").await.expect("escribe");
        file.commit().await.expect("confirma");
        drop(file);
        // Un trozo que se corta: se descarta.
        let Staging::Ready(mut file) = root.open_staging("s1", 5).expect("abre") else {
            panic!("staging corto");
        };
        file.write(b"basura").await.expect("escribe");
        file.rollback().await.expect("deshace");
        assert_eq!(root.staging_len("s1").expect("tamaño"), Some(5));
        // Restos más allá del offset (proceso cortado): se recortan al abrir.
        root.truncate_staging("s1", 5).expect("recorta");
        std::fs::write(
            tmp.path().join(".discodrilo/uploads/s1"),
            b"hola resto-sin-confirmar",
        )
        .expect("escribe");
        let Staging::Ready(mut file) = root.open_staging("s1", 5).expect("abre") else {
            panic!("staging corto");
        };
        file.write(b"mundo").await.expect("escribe");
        file.commit().await.expect("confirma");
        assert_eq!(
            std::fs::read(tmp.path().join(".discodrilo/uploads/s1")).expect("lee"),
            b"hola mundo"
        );
        assert!(matches!(
            root.open_staging("s1", 99).expect("abre"),
            Staging::Short(10)
        ));
    }

    #[test]
    fn publish_fail_creates_parents_and_never_overwrites() {
        let (tmp, root) = fixture();
        staged(&root, &tmp, "s1", b"nuevo");
        assert_eq!(
            root.publish_staging("s1", &path("docs/a.txt"), PublishPolicy::Fail)
                .expect("publica"),
            Published::Conflict(PublishConflict::Exists)
        );
        assert_eq!(
            std::fs::read(tmp.path().join("docs/a.txt")).expect("lee"),
            b"viejo"
        );
        assert!(staging_exists(&root, "s1"), "el staging se conserva");
        assert_eq!(
            root.publish_staging("s1", &path("docs/x/y/b.txt"), PublishPolicy::Fail)
                .expect("publica"),
            Published::Done(path("docs/x/y/b.txt"))
        );
        assert_eq!(
            std::fs::read(tmp.path().join("docs/x/y/b.txt")).expect("lee"),
            b"nuevo"
        );
        assert!(!staging_exists(&root, "s1"));
    }

    #[test]
    fn publish_into_existing_never_creates_parents() {
        let (tmp, root) = fixture();
        staged(&root, &tmp, "s1", b"nuevo");
        let missing = root.publish_staging_into_existing(
            "s1",
            &path("docs/no-existe/b.txt"),
            PublishPolicy::Fail,
        );
        assert!(matches!(missing, Err(FsError::NotFound)), "{missing:?}");
        assert!(!tmp.path().join("docs/no-existe").exists());
        assert!(staging_exists(&root, "s1"), "el staging se conserva");
        assert_eq!(
            root.publish_staging_into_existing("s1", &path("docs/b.txt"), PublishPolicy::Fail)
                .expect("publica"),
            Published::Done(path("docs/b.txt"))
        );
        assert_eq!(
            std::fs::read(tmp.path().join("docs/b.txt")).expect("lee"),
            b"nuevo"
        );
    }

    #[test]
    fn publish_replace_only_replaces_regular_files() {
        let (tmp, root) = fixture();
        staged(&root, &tmp, "s1", b"nuevo");
        std::fs::create_dir(tmp.path().join("docs/carpeta")).expect("dir");
        assert_eq!(
            root.publish_staging("s1", &path("docs/carpeta"), PublishPolicy::Replace)
                .expect("publica"),
            Published::Conflict(PublishConflict::IsDirectory)
        );
        assert_eq!(
            root.publish_staging("s1", &path("docs/a.txt"), PublishPolicy::Replace)
                .expect("publica"),
            Published::Done(path("docs/a.txt"))
        );
        assert_eq!(
            std::fs::read(tmp.path().join("docs/a.txt")).expect("lee"),
            b"nuevo"
        );
        staged(&root, &tmp, "s2", b"otro");
        assert_eq!(
            root.publish_staging("s2", &path("docs/libre.txt"), PublishPolicy::Replace)
                .expect("publica"),
            Published::Done(path("docs/libre.txt"))
        );
    }

    #[test]
    fn publish_rename_finds_a_free_name_that_fits() {
        let (tmp, root) = fixture();
        std::fs::write(tmp.path().join("docs/a (1).txt"), b"uno").expect("archivo");
        staged(&root, &tmp, "s1", b"nuevo");
        assert_eq!(
            root.publish_staging("s1", &path("docs/a.txt"), PublishPolicy::Rename)
                .expect("publica"),
            Published::Done(path("docs/a (2).txt"))
        );
        let long = format!("{}.txt", "x".repeat(251));
        std::fs::write(tmp.path().join("docs").join(&long), b"x").expect("archivo");
        staged(&root, &tmp, "s2", b"nuevo");
        assert_eq!(
            root.publish_staging("s2", &path(&format!("docs/{long}")), PublishPolicy::Rename)
                .expect("publica"),
            Published::Conflict(PublishConflict::NameTooLong)
        );
        assert!(staging_exists(&root, "s2"));
    }

    #[test]
    fn an_occupied_parent_is_a_conflict() {
        let (tmp, root) = fixture();
        staged(&root, &tmp, "s1", b"nuevo");
        assert_eq!(
            root.publish_staging("s1", &path("docs/a.txt/b.txt"), PublishPolicy::Rename)
                .expect("publica"),
            Published::Conflict(PublishConflict::ParentOccupied)
        );
        assert_eq!(
            root.plan_target(&path("docs/a.txt/b.txt")).expect("plan"),
            TargetState::Blocked
        );
        assert!(matches!(
            root.plan_target(&path("docs/a.txt")).expect("plan"),
            TargetState::File(TargetFile {
                modified: Some(_),
                ..
            })
        ));
        assert_eq!(
            root.plan_target(&path("docs")).expect("plan"),
            TargetState::Blocked
        );
        assert_eq!(
            root.plan_target(&path("nueva/sub/c.txt")).expect("plan"),
            TargetState::Free
        );
    }

    #[cfg(unix)]
    mod symlinks {
        use super::*;
        use crate::filesystem::PathError;
        use std::os::unix::fs::symlink;

        #[test]
        fn symlinks_in_the_target_are_never_followed() {
            let (tmp, root) = fixture();
            let outside = tempfile::tempdir().expect("fuera");
            symlink(outside.path(), tmp.path().join("docs/fuera")).expect("symlink");
            symlink("a.txt", tmp.path().join("docs/enlace")).expect("symlink");
            staged(&root, &tmp, "s1", b"nuevo");
            assert_eq!(
                root.publish_staging("s1", &path("docs/fuera/x.txt"), PublishPolicy::Fail)
                    .expect("publica"),
                Published::Conflict(PublishConflict::ParentOccupied)
            );
            assert_eq!(
                root.publish_staging("s1", &path("docs/enlace"), PublishPolicy::Replace)
                    .expect("publica"),
                Published::Conflict(PublishConflict::IsDirectory)
            );
            assert_eq!(
                root.plan_target(&path("docs/fuera/x.txt")).expect("plan"),
                TargetState::Blocked
            );
            assert_eq!(std::fs::read_dir(outside.path()).expect("lee").count(), 0);
            assert_eq!(
                std::fs::read(tmp.path().join("docs/a.txt")).expect("lee"),
                b"viejo"
            );
        }

        #[test]
        fn a_link_to_the_root_cannot_publish_a_windows_system_name() {
            let (tmp, root) = fixture();
            symlink("..", tmp.path().join("docs/raiz")).expect("symlink");
            staged(&root, &tmp, "s1", b"nuevo");
            let result = root.publish_staging_into_existing(
                "s1",
                &path("docs/raiz/PAGEFILE.SYS"),
                PublishPolicy::Replace,
            );
            assert!(
                matches!(result, Err(FsError::Path(PathError::SystemName))),
                "{result:?}"
            );
            assert!(!tmp.path().join("PAGEFILE.SYS").exists());
        }

        #[test]
        fn a_symlinked_staging_dir_is_not_followed() {
            let (tmp, root) = fixture();
            let outside = tempfile::tempdir().expect("fuera");
            std::fs::create_dir(tmp.path().join(INTERNAL_DIR)).expect("dir");
            symlink(
                outside.path(),
                tmp.path().join(INTERNAL_DIR).join(UPLOADS_DIR),
            )
            .expect("symlink");
            assert!(root.create_staging("s1").is_err());
            assert_eq!(std::fs::read_dir(outside.path()).expect("lee").count(), 0);
        }
    }
}
