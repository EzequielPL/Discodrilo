//! Operaciones que modifican un share (RF-7, RF-8, ADR 0025): crear carpetas,
//! renombrar, mover, enviar a la papelera, restaurar y purgar. La publicación de
//! subidas (`staging`) reutiliza estos auxiliares.
//!
//! Reglas (skill `discodrilo-rutas-seguras`):
//! - Las carpetas se abren componente a componente sin seguir symlinks.
//! - El elemento sobre el que se actúa nunca se sigue: un symlink se renombra,
//!   mueve o borra como enlace (ADR 0007).
//! - Nunca se sobrescribe: `renameat2(RENAME_NOREPLACE)` en Linux y, donde no se
//!   admite, comprobación justo antes del `rename`.
//! - En la raíz del share, los elementos del sistema de Windows no existen y sus
//!   nombres no se pueden usar. Se comprueba antes de tocar el disco y con la carpeta
//!   real, porque a la raíz también se llega por un symlink interno.
//! - Los archivos y carpetas nuevos heredan PUID/PGID (el proceso ya corre con
//!   ellos) y el `UMASK` del proceso.

use std::ffi::OsStr;
use std::path::{Path, PathBuf};

use cap_fs_ext::DirExt;
use cap_std::fs::Dir;
use serde::Deserialize;

use super::path::{validate_new_name, PathError, SharePath};
use super::root::{entry_from, is_system_in, Entry, FsError, FsResult, ShareRoot};

/// Carpeta interna de Discodrilo dentro de cada share (oculta, ADR 0007).
pub const INTERNAL_DIR: &str = ".discodrilo";
/// Papelera dentro de [`INTERNAL_DIR`] (RF-8).
pub const TRASH_DIR: &str = "trash";
/// Intentos máximos de nombre libre al restaurar con conflicto.
const MAX_RESTORE_ATTEMPTS: u32 = 1000;
/// Intentos máximos de nombre libre al mover con [`MoveConflict::Rename`].
const MAX_MOVE_ATTEMPTS: u32 = 1000;

/// Qué hacer al mover si el nombre ya está ocupado en el destino (ADR 0025 §19).
/// Reemplazar no es una opción: el que está se perdería.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MoveConflict {
    #[default]
    Fail,
    /// `archivo (1).ext`, `archivo (2).ext`…, el primero libre.
    Rename,
}

/// Carpeta padre ya abierta y nombre del elemento, sin seguir el último componente.
struct Located {
    parent: Dir,
    /// Ruta real de la carpeta padre dentro del share.
    parent_real: PathBuf,
    name: String,
}

impl ShareRoot {
    /// Localiza `path` sin seguir su último componente. La raíz no se puede mover.
    fn locate(&self, path: &SharePath) -> FsResult<Located> {
        let (Some(parent), Some(name)) = (path.parent(), path.name()) else {
            return Err(FsError::Forbidden);
        };
        let parent_real = self.resolve(&parent)?;
        if is_system_in(&parent_real, name) {
            return Err(FsError::NotFound);
        }
        let parent_dir = self.open_dir_nofollow(&parent_real)?;
        // Debe existir (como archivo, carpeta o enlace).
        parent_dir.symlink_metadata(name)?;
        Ok(Located {
            parent: parent_dir,
            parent_real,
            name: name.to_owned(),
        })
    }

    /// Ruta real de `path` (carpetas sin symlinks; el último componente se toma tal
    /// cual). Es la que se guarda en la papelera para poder restaurar aunque se
    /// borrara a través de un symlink interno (ADR 0008).
    pub fn real_path(&self, path: &SharePath) -> FsResult<SharePath> {
        let located = self.locate(path)?;
        let mut real = SharePath::root();
        for component in normalized(&located.parent_real).components() {
            let name = component.as_os_str().to_str().ok_or(FsError::Forbidden)?;
            real = real.child(name)?;
        }
        Ok(real.child(&located.name)?)
    }

    /// ¿Existe la papelera de este share? No la crea.
    pub fn trash_exists(&self) -> FsResult<bool> {
        Ok(self.existing_trash_dir()?.is_some())
    }

    /// Carpeta de destino ya resuelta y abierta sin seguir symlinks.
    fn open_target_dir(&self, path: &SharePath) -> FsResult<(Dir, PathBuf)> {
        let real = self.resolve(path)?;
        let dir = self.open_dir_nofollow(&real)?;
        Ok((dir, real))
    }

    /// Crea la carpeta `name` dentro de `parent`.
    pub fn create_dir(&self, parent: &SharePath, name: &str) -> FsResult<Entry> {
        validate_new_name(name)?;
        let (dir, real) = self.open_target_dir(parent)?;
        check_not_reserved(&real, name)?;
        dir.create_dir(name)?;
        let path = parent.child(name)?;
        let metadata = dir.symlink_metadata(name)?;
        Ok(entry_from(&path, &metadata, false))
    }

    /// Cambia el nombre de un elemento dentro de su misma carpeta.
    pub fn rename(&self, path: &SharePath, new_name: &str) -> FsResult<SharePath> {
        validate_new_name(new_name)?;
        let located = self.locate(path)?;
        let parent_path = path.parent().unwrap_or_default();
        if located.name == new_name {
            return Ok(path.clone());
        }
        check_not_reserved(&located.parent_real, new_name)?;
        let case_only = located.name.to_lowercase() == new_name.to_lowercase();
        rename_noreplace(
            &located.parent,
            OsStr::new(&located.name),
            &located.parent,
            OsStr::new(new_name),
            case_only,
        )?;
        Ok(parent_path.child(new_name)?)
    }

    /// Mueve un elemento a otra carpeta del mismo share conservando su nombre o, si está
    /// ocupado y se pide, con el primero libre. Devuelve la ruta final.
    pub fn move_to(
        &self,
        path: &SharePath,
        destination: &SharePath,
        on_conflict: MoveConflict,
    ) -> FsResult<SharePath> {
        let located = self.locate(path)?;
        let (target, target_real) = self.open_target_dir(destination)?;
        check_not_reserved(&target_real, &located.name)?;
        // Una carpeta no puede ir dentro de sí misma ni de sus descendientes.
        let source_real = normalized(&located.parent_real.join(&located.name));
        let target_real = normalized(&target_real);
        let is_dir = located.parent.symlink_metadata(&located.name)?.is_dir();
        if is_dir && is_same_or_inside(&target_real, &source_real) {
            return Err(FsError::InvalidMove);
        }
        if target_real == normalized(&located.parent_real) {
            return Ok(path.clone());
        }
        let attempts = match on_conflict {
            MoveConflict::Fail => 1,
            MoveConflict::Rename => MAX_MOVE_ATTEMPTS,
        };
        for attempt in 0..attempts {
            let candidate = moved_name(&located.name, attempt, is_dir);
            // Sin nombre libre que quepa: 409 claro en vez de un error del sistema.
            if candidate.len() > super::path::MAX_COMPONENT_BYTES {
                break;
            }
            match rename_noreplace(
                &located.parent,
                OsStr::new(&located.name),
                &target,
                OsStr::new(&candidate),
                false,
            ) {
                Ok(()) => return Ok(destination.child(&candidate)?),
                Err(FsError::AlreadyExists) => continue,
                Err(error) => return Err(error),
            }
        }
        Err(FsError::AlreadyExists)
    }

    /// Abre (creándola si hace falta) la papelera del share, sin seguir symlinks.
    fn trash_dir(&self) -> FsResult<Dir> {
        let root = self.open_dir_nofollow(Path::new("."))?;
        let internal = open_or_create_dir(&root, INTERNAL_DIR)?;
        open_or_create_dir(&internal, TRASH_DIR)
    }

    /// Envía un elemento a la papelera con el nombre interno `stored_name`
    /// (generado por el servidor). Es un `rename` dentro del share.
    pub fn move_to_trash(&self, path: &SharePath, stored_name: &str) -> FsResult<()> {
        let located = self.locate(path)?;
        let trash = self.trash_dir()?;
        rename_noreplace(
            &located.parent,
            OsStr::new(&located.name),
            &trash,
            OsStr::new(stored_name),
            false,
        )
    }

    /// Abre la papelera sin crearla; `None` si todavía no existe. Las consultas no
    /// deben crear `.discodrilo` en un share (p. ej. la conciliación al arrancar).
    fn existing_trash_dir(&self) -> FsResult<Option<Dir>> {
        let root = self.open_dir_nofollow(Path::new("."))?;
        let internal = match root.open_dir_nofollow(INTERNAL_DIR) {
            Ok(dir) => dir,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(error.into()),
        };
        match internal.open_dir_nofollow(TRASH_DIR) {
            Ok(dir) => Ok(Some(dir)),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(error.into()),
        }
    }

    /// ¿Sigue en la papelera el elemento `stored_name`? No crea la papelera.
    pub fn trash_contains(&self, stored_name: &str) -> FsResult<bool> {
        match self.existing_trash_dir()? {
            Some(trash) => exists_nofollow(&trash, stored_name),
            None => Ok(false),
        }
    }

    /// Nombres presentes en la papelera (para detectar huérfanos, ADR 0025 §7).
    /// No crea la papelera.
    pub fn trash_names(&self) -> FsResult<Vec<String>> {
        let Some(trash) = self.existing_trash_dir()? else {
            return Ok(Vec::new());
        };
        let mut names = Vec::new();
        for item in trash.entries()? {
            if let Ok(name) = item?.file_name().into_string() {
                names.push(name);
            }
        }
        Ok(names)
    }

    /// ¿Existe `path` (sin seguir su último componente)?
    pub fn exists_nofollow(&self, path: &SharePath) -> FsResult<bool> {
        match self.locate(path) {
            Ok(_) => Ok(true),
            Err(FsError::NotFound) => Ok(false),
            Err(error) => Err(error),
        }
    }

    /// Restaura `stored_name` a `original` (ADR 0008, ADR 0025 §4): recrea los padres
    /// que falten y, si el nombre está ocupado, usa `nombre (restaurado).ext`,
    /// `nombre (restaurado 2).ext`… Devuelve la ruta final.
    pub fn restore_from_trash(
        &self,
        stored_name: &str,
        original: &SharePath,
    ) -> FsResult<SharePath> {
        let (Some(parent), Some(name)) = (original.parent(), original.name()) else {
            return Err(FsError::Forbidden);
        };
        let trash = self.trash_dir()?;
        if !exists_nofollow(&trash, stored_name)? {
            return Err(FsError::NotFound);
        }
        let is_dir = trash.symlink_metadata(stored_name)?.is_dir();
        let target = self.ensure_dirs(&parent)?;
        for attempt in 0..MAX_RESTORE_ATTEMPTS {
            let candidate = restored_name(name, attempt, is_dir);
            // Sin nombre libre que quepa: 409 claro en vez de un error del sistema.
            if candidate.len() > super::path::MAX_COMPONENT_BYTES {
                return Err(FsError::AlreadyExists);
            }
            match rename_noreplace(
                &trash,
                OsStr::new(stored_name),
                &target,
                OsStr::new(&candidate),
                false,
            ) {
                Ok(()) => return Ok(parent.child(&candidate)?),
                Err(FsError::AlreadyExists) => continue,
                Err(error) => return Err(error),
            }
        }
        Err(FsError::AlreadyExists)
    }

    /// Abre la carpeta `path` creando las que falten. Si un componente existe y no
    /// es una carpeta real (archivo o symlink), falla con [`FsError::ParentOccupied`].
    pub(super) fn ensure_dirs(&self, path: &SharePath) -> FsResult<Dir> {
        let mut dir = self.open_dir_nofollow(Path::new("."))?;
        for component in path.components() {
            dir = match dir.symlink_metadata(component) {
                Ok(metadata) if metadata.is_dir() => dir.open_dir_nofollow(component)?,
                Ok(_) => return Err(FsError::ParentOccupied),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                    match dir.create_dir(component) {
                        Ok(()) => {}
                        // Otro proceso la creó a la vez: se usa la existente.
                        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
                        Err(e) => return Err(e.into()),
                    }
                    dir.open_dir_nofollow(component)?
                }
                Err(error) => return Err(error.into()),
            };
        }
        Ok(dir)
    }

    /// Borra definitivamente un elemento de la papelera.
    pub fn purge_from_trash(&self, stored_name: &str) -> FsResult<()> {
        let Some(trash) = self.existing_trash_dir()? else {
            return Ok(());
        };
        match remove_nofollow(&trash, stored_name) {
            Err(FsError::NotFound) => Ok(()),
            other => other,
        }
    }

    /// Borra definitivamente un elemento sin pasar por la papelera (solo admin,
    /// ADR 0025 §5). Un symlink se borra como enlace.
    pub fn delete_permanently(&self, path: &SharePath) -> FsResult<()> {
        let located = self.locate(path)?;
        remove_nofollow(&located.parent, &located.name)
    }
}

/// Nombre del intento `attempt` al restaurar: el original y luego
/// `nombre (restaurado).ext`, `nombre (restaurado 2).ext`…
pub fn restored_name(name: &str, attempt: u32, is_dir: bool) -> String {
    if attempt == 0 {
        return name.to_owned();
    }
    let suffix = if attempt == 1 {
        " (restaurado)".to_owned()
    } else {
        format!(" (restaurado {attempt})")
    };
    // Las carpetas no tienen extensión; `.` inicial tampoco cuenta.
    match name.rfind('.').filter(|_| !is_dir) {
        Some(dot) if dot > 0 => format!("{}{suffix}{}", &name[..dot], &name[dot..]),
        _ => format!("{name}{suffix}"),
    }
}

/// Nombre del intento `attempt` al publicar una subida con la política «renombrar»
/// (RF-5, ADR 0026 §4): el original y luego `archivo (1).ext`, `archivo (2).ext`…
/// El número va antes de la última extensión; sin extensión (o con `.` solo al
/// principio), al final. Puede superar 255 bytes: quien llama lo comprueba.
pub fn numbered_name(name: &str, attempt: u32) -> String {
    if attempt == 0 {
        return name.to_owned();
    }
    let suffix = format!(" ({attempt})");
    match name.rfind('.') {
        Some(dot) if dot > 0 => format!("{}{suffix}{}", &name[..dot], &name[dot..]),
        _ => format!("{name}{suffix}"),
    }
}

/// Nombre del intento `attempt` al mover: como al subir, pero en una carpeta el número va
/// al final (`Fotos 2024.06 (1)`), porque no tiene extensión.
fn moved_name(name: &str, attempt: u32, is_dir: bool) -> String {
    if is_dir && attempt > 0 {
        return format!("{name} ({attempt})");
    }
    numbered_name(name, attempt)
}

/// Rechaza un nombre nuevo que el sistema de Windows usa en la carpeta `real`, ya
/// resuelta. Los sufijos (« (1)», « (restaurado)») nunca producen uno de ellos.
pub(super) fn check_not_reserved(real: &Path, name: &str) -> FsResult<()> {
    if is_system_in(real, name) {
        return Err(PathError::SystemName.into());
    }
    Ok(())
}

fn is_same_or_inside(candidate: &Path, ancestor: &Path) -> bool {
    candidate.starts_with(ancestor)
}

/// Ruta real sin componentes `.` (la raíz del share queda vacía).
fn normalized(path: &Path) -> PathBuf {
    path.components()
        .filter(|c| matches!(c, std::path::Component::Normal(_)))
        .collect()
}

pub(super) fn exists_nofollow(dir: &Dir, name: &str) -> FsResult<bool> {
    match dir.symlink_metadata(name) {
        Ok(_) => Ok(true),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error.into()),
    }
}

pub(super) fn open_or_create_dir(parent: &Dir, name: &str) -> FsResult<Dir> {
    match parent.create_dir(name) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
        Err(error) => return Err(error.into()),
    }
    // Si alguien la ha sustituido por un symlink, falla en vez de seguirlo.
    Ok(parent.open_dir_nofollow(name)?)
}

/// Borra un archivo, enlace o carpeta (recursivamente) sin seguir el enlace.
pub(super) fn remove_nofollow(parent: &Dir, name: &str) -> FsResult<()> {
    let metadata = parent.symlink_metadata(name)?;
    if metadata.is_dir() {
        parent.remove_dir_all(name)?;
    } else {
        parent.remove_file(name)?;
    }
    Ok(())
}

/// `rename` sin sobrescribir. `case_only` permite cambiar solo mayúsculas en
/// sistemas de archivos que no las distinguen (donde el destino «existe» porque
/// es el mismo elemento).
pub(super) fn rename_noreplace(
    from_dir: &Dir,
    from: &OsStr,
    to_dir: &Dir,
    to: &OsStr,
    case_only: bool,
) -> FsResult<()> {
    #[cfg(target_os = "linux")]
    {
        use rustix::fs::{renameat_with, RenameFlags};
        match renameat_with(from_dir, from, to_dir, to, RenameFlags::NOREPLACE) {
            Ok(()) => return Ok(()),
            // Sistema de archivos sin `RENAME_NOREPLACE`: se usa la comprobación.
            Err(rustix::io::Errno::INVAL | rustix::io::Errno::NOSYS) => {}
            // En un montaje que no distingue mayúsculas (exFAT, SMB…) el destino
            // «existe» porque es el mismo elemento: se permite el cambio.
            Err(rustix::io::Errno::EXIST)
                if case_only && same_entry(from_dir, from, to_dir, to) =>
            {
                from_dir.rename(from, to_dir, to)?;
                return Ok(());
            }
            Err(errno) => return Err(std::io::Error::from(errno).into()),
        }
    }
    // Sin `RENAME_NOREPLACE` (u otros sistemas): comprobación previa. Si el destino
    // existe, solo se sigue cuando es el mismo elemento (cambio de mayúsculas en un
    // sistema que no las distingue); si es otro, nunca se sobrescribe.
    if exists_nofollow(to_dir, &to.to_string_lossy())?
        && !(case_only && same_entry(from_dir, from, to_dir, to))
    {
        return Err(FsError::AlreadyExists);
    }
    from_dir.rename(from, to_dir, to)?;
    Ok(())
}

/// ¿`from` y `to` son la misma entrada del sistema de archivos (mismo dispositivo
/// e inodo)? Si no se puede saber, se responde que no.
fn same_entry(from_dir: &Dir, from: &OsStr, to_dir: &Dir, to: &OsStr) -> bool {
    use cap_fs_ext::MetadataExt;
    match (from_dir.symlink_metadata(from), to_dir.symlink_metadata(to)) {
        (Ok(a), Ok(b)) => a.ino() != 0 && a.dev() == b.dev() && a.ino() == b.ino(),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> (tempfile::TempDir, ShareRoot) {
        let tmp = tempfile::tempdir().expect("tmp");
        let base = tmp.path();
        std::fs::create_dir_all(base.join("docs/sub")).expect("dirs");
        std::fs::create_dir_all(base.join("otra")).expect("dirs");
        std::fs::write(base.join("docs/a.txt"), b"hola").expect("archivo");
        std::fs::write(base.join("docs/sub/b.txt"), b"x").expect("archivo");
        let root = ShareRoot::open(base).expect("abre");
        (tmp, root)
    }

    fn path(raw: &str) -> SharePath {
        SharePath::parse(raw).expect("ruta")
    }

    #[test]
    fn restored_names_keep_the_extension() {
        assert_eq!(restored_name("foto.jpg", 0, false), "foto.jpg");
        assert_eq!(restored_name("foto.jpg", 1, false), "foto (restaurado).jpg");
        assert_eq!(
            restored_name("foto.jpg", 2, false),
            "foto (restaurado 2).jpg"
        );
        assert_eq!(restored_name("Fotos", 1, true), "Fotos (restaurado)");
        assert_eq!(
            restored_name("Fotos 2024.06", 1, true),
            "Fotos 2024.06 (restaurado)"
        );
        assert_eq!(restored_name("a.tar.gz", 1, false), "a.tar (restaurado).gz");
    }

    #[test]
    fn numbered_names_go_before_the_extension() {
        assert_eq!(numbered_name("archivo.txt", 0), "archivo.txt");
        assert_eq!(numbered_name("archivo.txt", 1), "archivo (1).txt");
        assert_eq!(numbered_name("archivo.txt", 12), "archivo (12).txt");
        assert_eq!(numbered_name("a.tar.gz", 2), "a.tar (2).gz");
        assert_eq!(numbered_name("LEEME", 1), "LEEME (1)");
        assert_eq!(numbered_name("año 2024.ñ", 1), "año 2024 (1).ñ");
        // Un `.` final cuenta como extensión vacía.
        assert_eq!(numbered_name("raro.", 1), "raro (1).");
    }

    #[test]
    fn creates_folders_without_overwriting() {
        let (tmp, root) = fixture();
        let entry = root.create_dir(&path("docs"), "nueva").expect("crea");
        assert_eq!(entry.path.to_string(), "docs/nueva");
        assert!(tmp.path().join("docs/nueva").is_dir());
        assert!(matches!(
            root.create_dir(&path("docs"), "nueva"),
            Err(FsError::AlreadyExists)
        ));
        assert!(matches!(
            root.create_dir(&path("docs"), "a.txt"),
            Err(FsError::AlreadyExists)
        ));
        assert!(matches!(
            root.create_dir(&path("docs"), ".x"),
            Err(FsError::Path(_))
        ));
        assert!(matches!(
            root.create_dir(&path("nada"), "x"),
            Err(FsError::NotFound)
        ));
    }

    #[test]
    fn renames_without_overwriting() {
        let (tmp, root) = fixture();
        std::fs::write(tmp.path().join("docs/c.txt"), b"c").expect("archivo");
        assert!(matches!(
            root.rename(&path("docs/a.txt"), "c.txt"),
            Err(FsError::AlreadyExists)
        ));
        assert_eq!(
            std::fs::read(tmp.path().join("docs/c.txt")).expect("lee"),
            b"c"
        );
        let renamed = root.rename(&path("docs/a.txt"), "z.txt").expect("renombra");
        assert_eq!(renamed.to_string(), "docs/z.txt");
        assert!(tmp.path().join("docs/z.txt").exists());
        let upper = root
            .rename(&path("docs/z.txt"), "Z.txt")
            .expect("mayúsculas");
        assert_eq!(upper.to_string(), "docs/Z.txt");
        assert!(matches!(
            root.rename(&SharePath::root(), "x"),
            Err(FsError::Forbidden)
        ));
    }

    /// Mover sin aceptar otro nombre, que es lo normal.
    fn move_to(root: &ShareRoot, from: &str, destination: &str) -> FsResult<SharePath> {
        root.move_to(&path(from), &path(destination), MoveConflict::Fail)
    }

    #[test]
    fn moves_within_the_share() {
        let (tmp, root) = fixture();
        let moved = move_to(&root, "docs/a.txt", "otra").expect("mueve");
        assert_eq!(moved.to_string(), "otra/a.txt");
        assert!(tmp.path().join("otra/a.txt").exists());
        assert!(matches!(
            move_to(&root, "docs", "docs/sub"),
            Err(FsError::InvalidMove)
        ));
        assert!(matches!(
            move_to(&root, "docs", "docs"),
            Err(FsError::InvalidMove)
        ));
        std::fs::write(tmp.path().join("docs/a.txt"), b"nuevo").expect("archivo");
        assert!(matches!(
            move_to(&root, "docs/a.txt", "otra"),
            Err(FsError::AlreadyExists)
        ));
        assert!(matches!(
            move_to(&root, "docs/a.txt", "docs/sub/b.txt"),
            Err(FsError::NotADirectory) | Err(FsError::Io(_))
        ));
    }

    #[test]
    fn moves_with_another_name_when_asked() {
        let (tmp, root) = fixture();
        let disk = |p: &str| tmp.path().join(p);
        let read = |p: &str| std::fs::read(disk(p)).expect("lee");
        let keep_both = |from: &str| root.move_to(&path(from), &path("otra"), MoveConflict::Rename);

        // Con el nombre libre lo conserva; ocupado, el primero libre, sin tocar los que hay.
        for (content, expected) in [
            ("uno", "otra/a.txt"),
            ("dos", "otra/a (1).txt"),
            ("tres", "otra/a (2).txt"),
        ] {
            std::fs::write(disk("docs/a.txt"), content).expect("archivo");
            let moved = keep_both("docs/a.txt").expect("mueve");
            assert_eq!(moved.to_string(), expected);
            assert!(!disk("docs/a.txt").exists());
        }
        assert_eq!(read("otra/a.txt"), b"uno");
        assert_eq!(read("otra/a (1).txt"), b"dos");
        assert_eq!(read("otra/a (2).txt"), b"tres");

        // En una carpeta el número va al final: no tiene extensión.
        for folder in ["docs/Fotos 2024.06", "otra/Fotos 2024.06"] {
            std::fs::create_dir(disk(folder)).expect("carpeta");
        }
        let moved = keep_both("docs/Fotos 2024.06").expect("mueve");
        assert_eq!(moved.to_string(), "otra/Fotos 2024.06 (1)");

        // Sin nombre libre que quepa, falla y no se mueve.
        let long = "x".repeat(super::super::path::MAX_COMPONENT_BYTES);
        std::fs::create_dir(disk("otra").join(&long)).expect("carpeta");
        std::fs::write(disk("docs").join(&long), b"x").expect("archivo");
        assert!(matches!(
            keep_both(&format!("docs/{long}")),
            Err(FsError::AlreadyExists)
        ));
        assert!(disk("docs").join(&long).exists());

        // Ni dentro de sí misma ni otro nombre si ya está en esa carpeta.
        assert!(matches!(
            root.move_to(&path("docs"), &path("docs/sub"), MoveConflict::Rename),
            Err(FsError::InvalidMove)
        ));
        let same = keep_both("otra/a.txt").expect("sin cambios");
        assert_eq!(same.to_string(), "otra/a.txt");
    }

    /// En `folder`, que es la raíz del share, no se puede crear nada con un nombre del
    /// sistema de Windows, y el intento no deja rastro.
    fn assert_reserved(tmp: &tempfile::TempDir, root: &ShareRoot, folder: &SharePath) {
        let reserved = |result: FsResult<()>| {
            assert!(
                matches!(result, Err(FsError::Path(PathError::SystemName))),
                "{result:?}"
            );
        };
        let suelto = folder.child("suelto.txt").expect("ruta");
        reserved(root.create_dir(folder, "$recycle.bin").map(drop));
        reserved(root.rename(&suelto, "PageFile.sys").map(drop));
        reserved(
            root.move_to(&path("docs/Config.Msi"), folder, MoveConflict::Rename)
                .map(drop),
        );
        let mut names: Vec<_> = std::fs::read_dir(tmp.path())
            .expect("lee")
            .map(|e| e.expect("e").file_name().into_string().expect("utf-8"))
            .collect();
        names.sort();
        assert_eq!(names, ["docs", "otra", "suelto.txt"]);
        assert!(tmp.path().join("docs/Config.Msi").exists());
    }

    #[test]
    fn windows_system_names_are_reserved_only_in_the_root() {
        let (tmp, root) = fixture();
        std::fs::write(tmp.path().join("suelto.txt"), b"x").expect("archivo");
        root.create_dir(&path("docs"), "Config.Msi").expect("crea");
        assert_reserved(&tmp, &root, &SharePath::root());

        // En una subcarpeta son nombres normales, también al restaurar.
        root.rename(&path("docs/a.txt"), "pagefile.sys")
            .expect("renombra");
        move_to(&root, "docs/pagefile.sys", "otra").expect("mueve");
        root.move_to_trash(&path("otra/pagefile.sys"), "t1")
            .expect("papelera");
        let restored = root
            .restore_from_trash("t1", &path("otra/pagefile.sys"))
            .expect("restaura");
        assert_eq!(restored.to_string(), "otra/pagefile.sys");
    }

    #[test]
    fn trash_round_trip_with_conflicts_and_missing_parents() {
        let (tmp, root) = fixture();
        root.move_to_trash(&path("docs/a.txt"), "t1")
            .expect("papelera");
        assert!(!tmp.path().join("docs/a.txt").exists());
        assert!(root.trash_contains("t1").expect("consulta"));
        assert_eq!(root.trash_names().expect("nombres"), ["t1"]);

        // Conflicto: el nombre original vuelve a existir.
        std::fs::write(tmp.path().join("docs/a.txt"), b"otro").expect("archivo");
        let restored = root
            .restore_from_trash("t1", &path("docs/a.txt"))
            .expect("restaura");
        assert_eq!(restored.to_string(), "docs/a (restaurado).txt");
        assert_eq!(
            std::fs::read(tmp.path().join("docs/a (restaurado).txt")).expect("lee"),
            b"hola"
        );

        // Padres ausentes: se recrean.
        root.move_to_trash(&path("docs/sub"), "t2")
            .expect("papelera");
        std::fs::remove_dir_all(tmp.path().join("docs")).expect("borra");
        let restored = root
            .restore_from_trash("t2", &path("docs/sub"))
            .expect("restaura");
        assert_eq!(restored.to_string(), "docs/sub");
        assert!(tmp.path().join("docs/sub/b.txt").exists());

        // Padre ocupado por un archivo: falla sin perder nada.
        root.move_to_trash(&path("docs/sub/b.txt"), "t3")
            .expect("papelera");
        std::fs::remove_dir_all(tmp.path().join("docs")).expect("borra");
        std::fs::write(tmp.path().join("docs"), b"archivo").expect("archivo");
        assert!(matches!(
            root.restore_from_trash("t3", &path("docs/sub/b.txt")),
            Err(FsError::ParentOccupied)
        ));
        assert!(root.trash_contains("t3").expect("sigue en la papelera"));

        root.purge_from_trash("t3").expect("purga");
        assert!(!root.trash_contains("t3").expect("consulta"));
        root.purge_from_trash("t3")
            .expect("purgar dos veces no falla");
    }

    #[test]
    fn deletes_permanently() {
        let (tmp, root) = fixture();
        root.delete_permanently(&path("docs")).expect("borra");
        assert!(!tmp.path().join("docs").exists());
        assert!(matches!(
            root.delete_permanently(&path("docs")),
            Err(FsError::NotFound)
        ));
    }

    #[test]
    fn internal_dir_stays_hidden() {
        let (_tmp, root) = fixture();
        root.move_to_trash(&path("docs/a.txt"), "t1")
            .expect("papelera");
        let names: Vec<_> = root
            .list(&SharePath::root())
            .expect("lista")
            .into_iter()
            .map(|e| e.name)
            .collect();
        assert!(!names.iter().any(|n| n.starts_with('.')), "{names:?}");
    }

    #[cfg(unix)]
    mod symlinks {
        use super::*;
        use std::os::unix::fs::symlink;

        #[test]
        fn links_are_moved_and_deleted_as_links() {
            let (tmp, root) = fixture();
            let outside = tempfile::tempdir().expect("fuera");
            std::fs::write(outside.path().join("secreto"), b"x").expect("archivo");
            symlink(
                outside.path().join("secreto"),
                tmp.path().join("docs/externo"),
            )
            .expect("symlink");
            root.rename(&path("docs/externo"), "enlace")
                .expect("renombra el enlace");
            root.move_to_trash(&path("docs/enlace"), "t1")
                .expect("papelera");
            root.purge_from_trash("t1").expect("purga");
            assert!(
                outside.path().join("secreto").exists(),
                "el destino no se toca"
            );

            symlink("sub", tmp.path().join("docs/atajo")).expect("symlink");
            root.delete_permanently(&path("docs/atajo"))
                .expect("borra el enlace");
            assert!(tmp.path().join("docs/sub/b.txt").exists());
        }

        /// Si un enlace se borra mientras se usa como carpeta, Linux puede abrir la
        /// carpeta que lo contiene (visto en ext4, ADR 0024 §14). La operación debe
        /// fallar, nunca actuar sobre lo que se llama igual en esa otra carpeta.
        #[test]
        fn a_link_deleted_meanwhile_never_redirects_to_its_parent() {
            use std::sync::atomic::{AtomicBool, Ordering};
            use std::sync::Arc;
            use std::time::{Duration, Instant};

            let (tmp, root) = fixture();
            let docs = tmp.path().join("docs");
            std::fs::write(docs.join("b.txt"), b"PADRE").expect("archivo");
            let stop = Arc::new(AtomicBool::new(false));
            let swapper = {
                let (stop, link) = (stop.clone(), docs.join("enlace"));
                std::thread::spawn(move || {
                    while !stop.load(Ordering::Relaxed) {
                        let _ = symlink("sub", &link);
                        std::thread::yield_now();
                        let _ = std::fs::remove_file(&link);
                    }
                })
            };
            let (mut deleted, mut created) = (0, 0);
            let deadline = Instant::now() + Duration::from_secs(30);
            let mut attempts = 0;
            while attempts < 20_000 || ((deleted == 0 || created == 0) && Instant::now() < deadline)
            {
                attempts += 1;
                if root.delete_permanently(&path("docs/enlace/b.txt")).is_ok() {
                    assert!(
                        docs.join("b.txt").exists(),
                        "se borró el de la carpeta padre"
                    );
                    std::fs::write(docs.join("sub/b.txt"), b"x").expect("archivo");
                    deleted += 1;
                }
                if root.create_dir(&path("docs/enlace"), "nueva").is_ok() {
                    assert!(!docs.join("nueva").exists(), "se creó en la carpeta padre");
                    std::fs::remove_dir(docs.join("sub/nueva")).expect("borra");
                    created += 1;
                }
            }
            stop.store(true, Ordering::Relaxed);
            swapper.join().expect("hilo");
            // La prueba solo vale si hubo operaciones con éxito durante la carrera.
            assert!(
                deleted > 0 && created > 0,
                "{deleted} borrados, {created} creadas"
            );
        }

        #[test]
        fn windows_system_names_are_reserved_through_a_link_to_the_root() {
            let (tmp, root) = fixture();
            std::fs::write(tmp.path().join("suelto.txt"), b"x").expect("archivo");
            std::fs::create_dir(tmp.path().join("docs/Config.Msi")).expect("dir");
            symlink("..", tmp.path().join("docs/raiz")).expect("symlink");
            assert_reserved(&tmp, &root, &path("docs/raiz"));

            // Los que ya están no se pueden tocar por el enlace.
            std::fs::write(tmp.path().join("pagefile.sys"), b"x").expect("archivo");
            let system = path("docs/raiz/pagefile.sys");
            for result in [
                root.rename(&system, "x").map(drop),
                root.move_to(&system, &path("otra"), MoveConflict::Fail)
                    .map(drop),
                root.move_to_trash(&system, "t1"),
                root.delete_permanently(&system),
            ] {
                assert!(matches!(result, Err(FsError::NotFound)), "{result:?}");
            }
            assert!(tmp.path().join("pagefile.sys").exists());
        }

        #[test]
        fn a_symlinked_internal_dir_is_not_followed() {
            let (tmp, root) = fixture();
            let outside = tempfile::tempdir().expect("fuera");
            symlink(outside.path(), tmp.path().join(INTERNAL_DIR)).expect("symlink");
            assert!(root.move_to_trash(&path("docs/a.txt"), "t1").is_err());
            assert!(tmp.path().join("docs/a.txt").exists());
            assert_eq!(std::fs::read_dir(outside.path()).expect("lee").count(), 0);
        }

        #[test]
        fn restore_does_not_follow_a_symlinked_parent() {
            let (tmp, root) = fixture();
            root.move_to_trash(&path("docs/sub/b.txt"), "t1")
                .expect("papelera");
            std::fs::remove_dir_all(tmp.path().join("docs/sub")).expect("borra");
            symlink("../otra", tmp.path().join("docs/sub")).expect("symlink");
            assert!(matches!(
                root.restore_from_trash("t1", &path("docs/sub/b.txt")),
                Err(FsError::ParentOccupied)
            ));
            assert!(!tmp.path().join("otra/b.txt").exists());
        }
    }
}
