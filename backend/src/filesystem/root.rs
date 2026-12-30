//! Raíz confinada de un share (ADR 0020): un `cap_std::fs::Dir` abierto al arrancar.
//! Toda operación es relativa a él; `cap-std` rechaza cualquier resolución que
//! salga del share, también a través de symlinks y en kernels sin `openat2`.
//!
//! Además, la ruta real (sin symlinks) de lo que se toca no puede contener
//! componentes ocultos ni pasar por los elementos del sistema de Windows de la raíz:
//! un symlink interno hacia `.discodrilo` o `$RECYCLE.BIN` queda bloqueado.
//! Tras resolverla, se abre componente a componente **sin seguir symlinks**: si
//! alguien sustituye una carpeta por un symlink entre la comprobación y el uso,
//! la apertura falla en vez de llegar a algo oculto (skill rutas-seguras).
//!
//! Las funciones son síncronas: los dominios las llaman en `spawn_blocking`.

use std::collections::VecDeque;
use std::ffi::OsString;
use std::io;
use std::ops::ControlFlow;
use std::path::{Component, Path, PathBuf};

use cap_fs_ext::{DirExt, FollowSymlinks, OpenOptionsFollowExt};
use cap_std::fs::{Dir, DirEntry, File, Metadata, OpenOptions};
use time::OffsetDateTime;

use super::path::{is_hidden_name, is_system_entry, PathError, SharePath};
use super::stats::{self, Space};
use crate::error::{AppError, ErrorCode};

/// Profundidad máxima de los recorridos (búsqueda y ZIP).
pub const MAX_WALK_DEPTH: usize = 256;

/// Symlinks que se siguen como máximo al resolver una ruta (como Linux).
const MAX_LINKS: usize = 40;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum EntryKind {
    File,
    Dir,
    /// Enlace deshabilitado (externo, roto o hacia algo oculto) o archivo especial.
    Other,
}

/// Metadatos de una entrada. Un symlink interno se describe como su destino.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entry {
    pub name: String,
    pub path: SharePath,
    pub kind: EntryKind,
    /// Tamaño en bytes (solo archivos).
    pub size: Option<u64>,
    pub modified: Option<OffsetDateTime>,
    pub symlink: bool,
    /// No se puede abrir ni seguir (symlink externo, roto u oculto).
    pub disabled: bool,
}

impl Entry {
    /// Validador fuerte para `ETag`/`If-Range` (RFC 9110 exige comparación fuerte
    /// en `If-Range`): tamaño y fecha en nanosegundos.
    pub fn etag(&self) -> Option<String> {
        let size = self.size?;
        let modified = self.modified?.unix_timestamp_nanos();
        Some(format!("\"{size:x}-{modified:x}\""))
    }
}

#[derive(Debug)]
pub enum FsError {
    NotFound,
    /// Fuera del share o sin permiso del sistema.
    Forbidden,
    NotADirectory,
    IsADirectory,
    /// Ya existe algo con ese nombre (nunca se sobrescribe, ADR 0025).
    AlreadyExists,
    /// Montaje de solo lectura (`EROFS`).
    ReadOnly,
    /// Disco lleno (`ENOSPC`).
    NoSpace,
    /// El `rename` cruza dispositivos (`EXDEV`, ADR 0007).
    CrossDevice,
    /// Mover una carpeta dentro de sí misma.
    InvalidMove,
    /// Un padre de la ruta de restauración es un archivo (ADR 0008).
    ParentOccupied,
    Path(PathError),
    Io(io::Error),
}

impl From<PathError> for FsError {
    fn from(error: PathError) -> Self {
        match error {
            PathError::Hidden | PathError::System => Self::NotFound,
            PathError::Invalid | PathError::InvalidName | PathError::SystemName => {
                Self::Path(error)
            }
        }
    }
}

impl From<io::Error> for FsError {
    fn from(error: io::Error) -> Self {
        match error.kind() {
            io::ErrorKind::NotFound => Self::NotFound,
            io::ErrorKind::PermissionDenied => Self::Forbidden,
            io::ErrorKind::NotADirectory => Self::NotADirectory,
            io::ErrorKind::IsADirectory => Self::IsADirectory,
            io::ErrorKind::AlreadyExists => Self::AlreadyExists,
            io::ErrorKind::ReadOnlyFilesystem => Self::ReadOnly,
            io::ErrorKind::StorageFull => Self::NoSpace,
            io::ErrorKind::CrossesDevices => Self::CrossDevice,
            _ if is_symlink_loop(&error) => Self::Forbidden,
            _ => Self::Io(error),
        }
    }
}

#[cfg(unix)]
fn is_symlink_loop(error: &io::Error) -> bool {
    error.raw_os_error() == Some(nix::libc::ELOOP)
}

#[cfg(not(unix))]
fn is_symlink_loop(_error: &io::Error) -> bool {
    false
}

impl From<FsError> for AppError {
    fn from(error: FsError) -> Self {
        match error {
            FsError::NotFound => AppError::new(ErrorCode::NotFound, "No existe."),
            FsError::Forbidden => {
                AppError::new(ErrorCode::Forbidden, "No se puede acceder a este elemento.")
            }
            FsError::NotADirectory => AppError::invalid("No es una carpeta."),
            FsError::IsADirectory => AppError::invalid("Es una carpeta."),
            FsError::AlreadyExists => AppError::conflict("Ya existe un elemento con ese nombre."),
            FsError::ReadOnly => AppError::new(
                ErrorCode::ShareReadOnly,
                "La carpeta compartida es de solo lectura.",
            ),
            FsError::NoSpace => AppError::new(
                ErrorCode::InsufficientStorage,
                "No queda espacio en el disco.",
            ),
            FsError::CrossDevice => AppError::new(
                ErrorCode::CrossDeviceOperation,
                "El destino está en otro disco o montaje.",
            ),
            FsError::InvalidMove => {
                AppError::invalid("No se puede mover una carpeta dentro de sí misma.")
            }
            FsError::ParentOccupied => AppError::conflict(
                "No se puede restaurar: un archivo ocupa el lugar de una carpeta de la ruta.",
            ),
            FsError::Path(e) => e.into(),
            FsError::Io(e) => AppError::internal(e),
        }
    }
}

pub type FsResult<T> = Result<T, FsError>;

/// Paso de [`ShareRoot::walk_levels`].
#[derive(Debug)]
pub enum Step<'a> {
    /// Va a abrir otra carpeta: también se puede parar aquí, aunque estén vacías.
    Folder,
    /// Un elemento visible.
    Item(Item<'a>),
}

/// Elemento del que solo se ha leído el nombre.
#[derive(Debug)]
pub struct Item<'a> {
    pub name: &'a str,
    root: &'a ShareRoot,
    folder: &'a SharePath,
    source: &'a DirEntry,
    symlink: bool,
}

impl Item<'_> {
    /// Lee sus metadatos. `None` si ha desaparecido, no se puede leer o es un enlace
    /// deshabilitado.
    pub fn entry(&self) -> Option<Entry> {
        let path = self.folder.child(self.name).ok()?;
        let entry = if self.symlink {
            self.root.describe_link(&path).ok()?
        } else {
            entry_from(&path, &self.source.metadata().ok()?, false)
        };
        (!entry.disabled).then_some(entry)
    }
}

#[derive(Debug)]
pub struct ShareRoot {
    dir: Dir,
}

impl ShareRoot {
    /// Abre la carpeta del share. La ruta la fija el servidor, nunca el cliente.
    pub fn open(path: &Path) -> io::Result<Self> {
        let dir = Dir::open_ambient_dir(path, cap_std::ambient_authority())?;
        Ok(Self { dir })
    }

    /// Abre una carpeta como otra raíz confinada, para compartirla suelta (ADR 0034). No
    /// sigue symlinks y cada componente tiene que llamarse exactamente así en el disco:
    /// en uno que no distingue mayúsculas, la misma carpeta entraría dos veces.
    pub fn open_folder(&self, path: &SharePath) -> FsResult<Self> {
        let mut dir = self.dir.try_clone()?;
        for component in path.components() {
            if !has_folder(&dir, component)? {
                return Err(FsError::NotFound);
            }
            dir = dir.open_dir_nofollow(component)?;
        }
        Ok(Self { dir })
    }

    /// Nombres de las subcarpetas reales (sin symlinks), sin ordenar. Incluye las
    /// ocultas. Falla si no se puede leer la carpeta.
    pub fn folder_names(&self) -> FsResult<Vec<String>> {
        let mut names = Vec::new();
        for item in self.dir.entries()? {
            let item = item?;
            // Lo que desaparece a mitad se omite.
            if !item.file_type().is_ok_and(|kind| kind.is_dir()) {
                continue;
            }
            if let Ok(name) = item.file_name().into_string() {
                names.push(name);
            }
        }
        Ok(names)
    }

    /// ¿Se puede listar la subcarpeta `name`?
    pub fn can_read_folder(&self, name: &str) -> bool {
        self.dir
            .open_dir_nofollow(name)
            .and_then(|dir| dir.entries().map(|_| ()))
            .is_ok()
    }

    /// `path` (ya sin symlinks) con los nombres que tiene de verdad en el disco: en uno
    /// que no distingue mayúsculas, «FOTOS» llega a «Fotos». Lo que no se encuentra se
    /// deja igual.
    pub fn exact_path(&self, path: &SharePath) -> FsResult<SharePath> {
        let mut dir = self.dir.try_clone()?;
        let mut exact = SharePath::root();
        let last = path.components().len().saturating_sub(1);
        for (i, component) in path.components().iter().enumerate() {
            let mut name = component.clone();
            for item in dir.entries()? {
                let Ok(found) = item?.file_name().into_string() else {
                    continue;
                };
                if found == *component {
                    name = found;
                    break;
                }
                if found.to_lowercase() == component.to_lowercase() {
                    name = found;
                }
            }
            if i < last {
                dir = dir.open_dir_nofollow(&name)?;
            }
            exact = exact.child(&name)?;
        }
        Ok(exact)
    }

    /// ¿Está en un montaje de solo lectura?
    pub fn is_read_only(&self) -> bool {
        stats::read_only(&self.dir)
    }

    /// Espacio de su disco, si el sistema lo informa.
    pub fn space(&self) -> Option<Space> {
        stats::space(&self.dir)
    }

    /// Resuelve `path` dentro del share sin symlinks y comprueba que su ruta real
    /// no contiene componentes ocultos ni elementos del sistema de Windows.
    ///
    /// Sigue los enlaces uno a uno, leyendo su destino, en vez de pedírselo al
    /// sistema: si un enlace se borra mientras Linux lo sigue, puede abrir la
    /// carpeta que lo contiene, y la ruta real sería la de otro sitio (ADR 0024 §14).
    pub(super) fn resolve(&self, path: &SharePath) -> FsResult<PathBuf> {
        // Carpetas abiertas desde la raíz (sin incluirla), con su nombre real.
        let mut opened: Vec<(OsString, Dir)> = Vec::new();
        // El último componente no se abre: puede ser un archivo o no ser legible.
        let mut last = None;
        let mut pending: VecDeque<OsString> =
            path.components().iter().map(OsString::from).collect();
        let mut links = 0;
        while let Some(name) = pending.pop_front() {
            if name == ".." {
                // Por encima de la raíz del share no hay nada.
                opened.pop().ok_or(FsError::Forbidden)?;
                continue;
            }
            if is_system_entry(opened.is_empty(), &name.to_string_lossy()) {
                return Err(FsError::NotFound);
            }
            let dir = opened.last().map_or(&self.dir, |(_, dir)| dir);
            let metadata = dir.symlink_metadata(&name)?;
            if metadata.file_type().is_symlink() {
                links += 1;
                if links > MAX_LINKS {
                    return Err(FsError::Forbidden);
                }
                match dir.read_link_contents(&name) {
                    Ok(target) => {
                        for component in link_components(&target)?.into_iter().rev() {
                            pending.push_front(component);
                        }
                    }
                    // Ya no es un enlace: se vuelve a mirar qué hay.
                    Err(error) if error.kind() == io::ErrorKind::InvalidInput => {
                        pending.push_front(name);
                    }
                    Err(error) => return Err(error.into()),
                }
            } else if pending.is_empty() {
                last = Some(name);
            } else {
                let next = dir.open_dir_nofollow(&name)?;
                opened.push((name, next));
            }
        }
        let mut real = PathBuf::new();
        for name in opened.into_iter().map(|(name, _)| name).chain(last) {
            if name.to_str().is_none_or(is_hidden_name) {
                return Err(FsError::NotFound);
            }
            real.push(name);
        }
        if real.as_os_str().is_empty() {
            real.push(".");
        }
        Ok(real)
    }

    /// Abre la carpeta `real` (ya resuelta) sin seguir symlinks en ningún componente.
    pub(super) fn open_dir_nofollow(&self, real: &Path) -> FsResult<Dir> {
        let mut dir = self.dir.try_clone()?;
        for component in real.components() {
            match component {
                Component::Normal(name) => dir = dir.open_dir_nofollow(name)?,
                Component::CurDir => {}
                _ => return Err(FsError::Forbidden),
            }
        }
        Ok(dir)
    }

    /// Carpeta padre (abierta sin seguir symlinks) y nombre final de `real`.
    pub(super) fn split_nofollow<'a>(
        &self,
        real: &'a Path,
    ) -> FsResult<(Dir, &'a std::ffi::OsStr)> {
        let name = real.file_name().ok_or(FsError::Forbidden)?;
        let parent = real.parent().unwrap_or(Path::new("."));
        Ok((self.open_dir_nofollow(parent)?, name))
    }

    /// ¿El último componente de la ruta pedida es un symlink?
    fn is_symlink(&self, path: &SharePath) -> bool {
        !path.is_root()
            && self
                .dir
                .symlink_metadata(path.to_relative())
                .is_ok_and(|m| m.file_type().is_symlink())
    }

    /// Metadatos de un elemento (sigue symlinks internos).
    pub fn entry(&self, path: &SharePath) -> FsResult<Entry> {
        let real = self.resolve(path)?;
        let metadata = if path.is_root() {
            self.dir.dir_metadata()?
        } else {
            let (parent, name) = self.split_nofollow(&real)?;
            let metadata = parent.symlink_metadata(name)?;
            // La ruta real no tenía symlinks: si ahora lo es, la han cambiado.
            if metadata.file_type().is_symlink() {
                return Err(FsError::Forbidden);
            }
            metadata
        };
        Ok(entry_from(path, &metadata, self.is_symlink(path)))
    }

    /// Contenido visible de una carpeta, sin ordenar. Los ocultos y los elementos del
    /// sistema de Windows no aparecen.
    pub fn list(&self, path: &SharePath) -> FsResult<Vec<Entry>> {
        let real = self.resolve(path)?;
        let dir = self.open_dir_nofollow(&real)?;
        let mut entries = Vec::new();
        for item in dir.entries()? {
            let item = item?;
            let Ok(name) = item.file_name().into_string() else {
                continue;
            };
            if is_system_in(&real, &name) {
                continue;
            }
            let Ok(child) = path.child(&name) else {
                continue;
            };
            // Lo que desaparece entre `read_dir` y `stat` se omite en vez de hacer
            // fallar todo el listado con 404.
            let entry = match item.file_type() {
                Ok(kind) if kind.is_symlink() => self.describe_link(&child),
                Ok(_) => item
                    .metadata()
                    .map(|m| entry_from(&child, &m, false))
                    .map_err(FsError::from),
                Err(error) => Err(error.into()),
            };
            match entry {
                Ok(entry) => entries.push(entry),
                Err(FsError::NotFound) => {}
                Err(error) => return Err(error),
            }
        }
        Ok(entries)
    }

    /// Como [`ShareRoot::entry`], pero si el último componente es un symlink
    /// deshabilitado (externo, roto, en bucle u oculto) lo describe como en el
    /// listado en vez de fallar. Usarlo como carpeta intermedia sigue fallando.
    pub fn describe(&self, path: &SharePath) -> FsResult<Entry> {
        let error = match self.entry(path) {
            Ok(entry) => return Ok(entry),
            Err(error @ FsError::Io(_)) => return Err(error),
            Err(error) => error,
        };
        let (Some(parent), Some(name)) = (path.parent(), path.name()) else {
            return Err(error);
        };
        let parent_real = self.resolve(&parent)?;
        if is_system_in(&parent_real, name) {
            return Err(FsError::NotFound);
        }
        let parent_dir = self.open_dir_nofollow(&parent_real)?;
        match parent_dir.symlink_metadata(name) {
            Ok(metadata) if metadata.file_type().is_symlink() => Ok(disabled_link(path)),
            _ => Err(error),
        }
    }

    /// Describe un symlink leído de un directorio sin fallar si es malo.
    fn describe_link(&self, child: &SharePath) -> FsResult<Entry> {
        match self.entry(child) {
            Ok(entry) => Ok(entry),
            Err(FsError::Io(error)) => Err(FsError::Io(error)),
            // Externo, roto, en bucle u oculto: se lista deshabilitado.
            Err(_) => Ok(disabled_link(child)),
        }
    }

    /// Abre un archivo para leer. Los metadatos salen del descriptor abierto, así
    /// que describen exactamente los bytes que se van a leer.
    pub fn open_file(&self, path: &SharePath) -> FsResult<(File, Entry)> {
        if path.is_root() {
            return Err(FsError::IsADirectory);
        }
        let real = self.resolve(path)?;
        let (parent, name) = self.split_nofollow(&real)?;
        // En Windows abrir una carpeta para leer falla con «acceso denegado».
        if parent.symlink_metadata(name)?.is_dir() {
            return Err(FsError::IsADirectory);
        }
        let mut options = OpenOptions::new();
        options.read(true).follow(FollowSymlinks::No);
        let file = parent.open_with(name, &options)?;
        let entry = entry_from(path, &file.metadata()?, self.is_symlink(path));
        match entry.kind {
            EntryKind::File => Ok((file, entry)),
            EntryKind::Dir => Err(FsError::IsADirectory),
            EntryKind::Other => Err(FsError::Forbidden),
        }
    }

    /// Recorre en profundidad lo que cuelga de `start` (sin incluirlo). No entra en
    /// symlinks a carpetas ni en ocultos; omite los enlaces deshabilitados. Los
    /// errores de subcarpetas sin permiso se omiten. `visit` puede detenerlo.
    pub fn walk(
        &self,
        start: &SharePath,
        visit: &mut dyn FnMut(&Entry) -> ControlFlow<()>,
    ) -> FsResult<()> {
        let mut stack = vec![(start.clone(), 0usize)];
        while let Some((dir, depth)) = stack.pop() {
            let entries = match self.list(&dir) {
                Ok(entries) => entries,
                Err(error) if dir != *start => {
                    tracing::debug!(?error, "se omite una carpeta en el recorrido");
                    continue;
                }
                Err(error) => return Err(error),
            };
            for entry in entries {
                if entry.disabled {
                    continue;
                }
                if visit(&entry).is_break() {
                    return Ok(());
                }
                if entry.kind == EntryKind::Dir && !entry.symlink && depth < MAX_WALK_DEPTH {
                    stack.push((entry.path.clone(), depth + 1));
                }
            }
        }
        Ok(())
    }

    /// Recorre todo el share por niveles (primero lo menos profundo), empezando por lo
    /// que cuelga de `first` y siguiendo con el resto, sin repetirlo. Si `first` no se
    /// puede abrir, empieza por la raíz. Omite lo mismo que [`ShareRoot::walk`], pero
    /// solo lee los metadatos de lo que pida `visit`, que puede detenerlo.
    pub fn walk_levels(
        &self,
        first: &SharePath,
        visit: &mut dyn FnMut(Step<'_>) -> ControlFlow<()>,
    ) -> FsResult<()> {
        let first = self.real_folder(first);
        if let Some(first) = &first {
            if self.walk_from(first, None, visit)?.is_break() {
                return Ok(());
            }
        }
        self.walk_from(&SharePath::root(), first.as_ref(), visit)
            .map(|_| ())
    }

    /// Ruta sin symlinks y con sus nombres exactos, para reconocerla en el recorrido.
    /// `None` si es la raíz o no se puede resolver.
    fn real_folder(&self, path: &SharePath) -> Option<SharePath> {
        let mut real = SharePath::root();
        for component in self.resolve(path).ok()?.components() {
            if let Component::Normal(name) = component {
                real = real.child(name.to_str()?).ok()?;
            }
        }
        let real = self.exact_path(&real).ok()?;
        (!real.is_root()).then_some(real)
    }

    /// Recorre por niveles lo que cuelga de `start` (una ruta real) sin entrar en `skip`.
    /// Solo falla si no se puede leer la raíz.
    fn walk_from(
        &self,
        start: &SharePath,
        skip: Option<&SharePath>,
        visit: &mut dyn FnMut(Step<'_>) -> ControlFlow<()>,
    ) -> FsResult<ControlFlow<()>> {
        let mut pending = VecDeque::from([start.clone()]);
        while let Some(folder) = pending.pop_front() {
            if visit(Step::Folder).is_break() {
                return Ok(ControlFlow::Break(()));
            }
            match self.visit_folder(&folder, skip, &mut pending, visit) {
                Ok(ControlFlow::Continue(())) => {}
                Ok(ControlFlow::Break(())) => return Ok(ControlFlow::Break(())),
                Err(error) if folder.is_root() => return Err(error),
                Err(error) => tracing::debug!(?error, "se omite una carpeta en el recorrido"),
            }
        }
        Ok(ControlFlow::Continue(()))
    }

    /// Visita lo que hay en `folder` (una ruta real) y deja en `pending` sus subcarpetas.
    fn visit_folder(
        &self,
        folder: &SharePath,
        skip: Option<&SharePath>,
        pending: &mut VecDeque<SharePath>,
        visit: &mut dyn FnMut(Step<'_>) -> ControlFlow<()>,
    ) -> FsResult<ControlFlow<()>> {
        let dir = self.open_dir_nofollow(&folder.to_relative())?;
        for source in dir.entries()? {
            let source = source?;
            let Ok(name) = source.file_name().into_string() else {
                continue;
            };
            if is_hidden_name(&name) || is_system_entry(folder.is_root(), &name) {
                continue;
            }
            // Algunos discos no dicen el tipo al listar: hay que preguntarlo aparte.
            let kind = match source.file_type() {
                Ok(kind) if kind.is_file() || kind.is_dir() || kind.is_symlink() => kind,
                _ => match source.metadata() {
                    Ok(metadata) => metadata.file_type(),
                    Err(_) => continue,
                },
            };
            let item = Item {
                name: &name,
                root: self,
                folder,
                source: &source,
                symlink: kind.is_symlink(),
            };
            if visit(Step::Item(item)).is_break() {
                return Ok(ControlFlow::Break(()));
            }
            if kind.is_dir() && folder.components().len() < MAX_WALK_DEPTH {
                let child = folder.child(&name)?;
                if skip != Some(&child) {
                    pending.push_back(child);
                }
            }
        }
        Ok(ControlFlow::Continue(()))
    }
}

/// ¿Hay en `dir` una carpeta real que se llama exactamente `name`?
fn has_folder(dir: &Dir, name: &str) -> FsResult<bool> {
    for item in dir.entries()? {
        let item = item?;
        if item.file_name() == name {
            return Ok(item.file_type()?.is_dir());
        }
    }
    Ok(false)
}

/// ¿`name` es un elemento del sistema de Windows dentro de la carpeta `real`, ya
/// resuelta con [`ShareRoot::resolve`]?
pub(super) fn is_system_in(real: &Path, name: &str) -> bool {
    is_system_entry(real == Path::new("."), name)
}

/// Componentes del destino de un symlink. Un destino absoluto apunta fuera del share.
fn link_components(target: &Path) -> FsResult<Vec<OsString>> {
    if target.as_os_str().is_empty() {
        return Err(FsError::NotFound);
    }
    let mut components = Vec::new();
    for component in target.components() {
        match component {
            Component::Normal(_) | Component::ParentDir => {
                components.push(component.as_os_str().to_owned());
            }
            Component::CurDir => {}
            Component::RootDir | Component::Prefix(_) => return Err(FsError::Forbidden),
        }
    }
    Ok(components)
}

/// Symlink que no se puede seguir, sin revelar su destino.
fn disabled_link(path: &SharePath) -> Entry {
    Entry {
        name: path.name().unwrap_or_default().to_owned(),
        path: path.clone(),
        kind: EntryKind::Other,
        size: None,
        modified: None,
        symlink: true,
        disabled: true,
    }
}

pub(super) fn entry_from(path: &SharePath, metadata: &Metadata, symlink: bool) -> Entry {
    let kind = if metadata.is_file() {
        EntryKind::File
    } else if metadata.is_dir() {
        EntryKind::Dir
    } else {
        EntryKind::Other
    };
    let modified = metadata
        .modified()
        .ok()
        .map(|t| OffsetDateTime::from(t.into_std()));
    Entry {
        name: path.name().unwrap_or_default().to_owned(),
        path: path.clone(),
        kind,
        size: (kind == EntryKind::File).then(|| metadata.len()),
        modified,
        symlink,
        disabled: kind == EntryKind::Other,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> (tempfile::TempDir, ShareRoot) {
        let tmp = tempfile::tempdir().expect("tmp");
        let base = tmp.path();
        std::fs::create_dir_all(base.join("docs/sub")).expect("dirs");
        std::fs::create_dir_all(base.join(".discodrilo/trash")).expect("oculto");
        std::fs::write(base.join("docs/a.txt"), b"hola").expect("archivo");
        std::fs::write(base.join("docs/sub/b.txt"), b"x").expect("archivo");
        std::fs::write(base.join("docs/.secreto"), b"x").expect("archivo");
        std::fs::write(base.join(".discodrilo/trash/t"), b"x").expect("archivo");
        let root = ShareRoot::open(base).expect("abre");
        (tmp, root)
    }

    fn path(raw: &str) -> SharePath {
        SharePath::parse(raw).expect("ruta")
    }

    #[test]
    fn lists_without_hidden_entries() {
        let (_tmp, root) = fixture();
        let mut names: Vec<_> = root
            .list(&path("docs"))
            .expect("lista")
            .into_iter()
            .map(|e| (e.name, e.kind))
            .collect();
        names.sort_by(|a, b| a.0.cmp(&b.0));
        assert_eq!(
            names,
            [
                ("a.txt".to_owned(), EntryKind::File),
                ("sub".to_owned(), EntryKind::Dir)
            ]
        );
        let top: Vec<_> = root
            .list(&SharePath::root())
            .expect("raíz")
            .into_iter()
            .map(|e| e.name)
            .collect();
        assert_eq!(top, ["docs"]);
    }

    /// Lo que Windows deja en la raíz de un disco, y lo mismo en una subcarpeta.
    fn windows_disk() -> (tempfile::TempDir, ShareRoot) {
        let (tmp, root) = fixture();
        for dir in ["", "docs"] {
            let dir = tmp.path().join(dir);
            std::fs::create_dir(dir.join("$Recycle.Bin")).expect("dir");
            std::fs::write(dir.join("$Recycle.Bin/borrado.txt"), b"x").expect("archivo");
            std::fs::write(dir.join("pagefile.sys"), b"x").expect("archivo");
        }
        (tmp, root)
    }

    #[test]
    fn windows_system_entries_are_skipped_only_in_the_root() {
        let (_tmp, root) = windows_disk();
        let mut seen = Vec::new();
        root.walk(&SharePath::root(), &mut |e| {
            seen.push(e.path.to_string());
            ControlFlow::Continue(())
        })
        .expect("recorre");
        seen.sort();
        assert_eq!(
            seen,
            [
                "docs",
                "docs/$Recycle.Bin",
                "docs/$Recycle.Bin/borrado.txt",
                "docs/a.txt",
                "docs/pagefile.sys",
                "docs/sub",
                "docs/sub/b.txt",
            ]
        );
        assert!(root.open_file(&path("docs/pagefile.sys")).is_ok());
    }

    #[test]
    fn a_folder_is_opened_by_its_exact_name() {
        let (_tmp, root) = fixture();
        let sub = root.open_folder(&path("docs/sub")).expect("abre");
        let names: Vec<_> = sub
            .list(&SharePath::root())
            .expect("lista")
            .into_iter()
            .map(|e| e.name)
            .collect();
        assert_eq!(names, ["b.txt"]);
        for missing in ["Docs", "docs/SUB", "docs/a.txt", "nada", "docs/sub/nada"] {
            assert!(
                matches!(root.open_folder(&path(missing)), Err(FsError::NotFound)),
                "{missing}"
            );
        }
        assert!(root.can_read_folder("docs"));
        assert!(root
            .folder_names()
            .expect("carpetas")
            .contains(&"docs".to_owned()));
    }

    #[test]
    fn reads_files_and_reports_metadata() {
        let (_tmp, root) = fixture();
        let (_file, entry) = root.open_file(&path("docs/a.txt")).expect("abre");
        assert_eq!(entry.size, Some(4));
        assert!(entry.etag().is_some());
        assert!(matches!(
            root.open_file(&path("docs")),
            Err(FsError::IsADirectory)
        ));
        assert!(matches!(
            root.open_file(&path("docs/nada")),
            Err(FsError::NotFound)
        ));
        assert!(matches!(
            root.list(&path("docs/a.txt")),
            Err(FsError::NotADirectory) | Err(FsError::Io(_))
        ));
    }

    #[test]
    fn walk_visits_everything_visible() {
        let (_tmp, root) = fixture();
        let mut seen = Vec::new();
        root.walk(&SharePath::root(), &mut |e| {
            seen.push(e.path.to_string());
            ControlFlow::Continue(())
        })
        .expect("recorre");
        seen.sort();
        assert_eq!(seen, ["docs", "docs/a.txt", "docs/sub", "docs/sub/b.txt"]);
    }

    #[test]
    fn walk_can_stop_early() {
        let (_tmp, root) = fixture();
        let mut count = 0;
        root.walk(&SharePath::root(), &mut |_| {
            count += 1;
            ControlFlow::Break(())
        })
        .expect("recorre");
        assert_eq!(count, 1);
    }

    /// Rutas que visita `walk_levels`, en orden.
    fn levels(root: &ShareRoot, first: &str) -> Vec<String> {
        let mut seen = Vec::new();
        root.walk_levels(&path(first), &mut |step| {
            if let Step::Item(item) = step {
                seen.extend(item.entry().map(|entry| entry.path.to_string()));
            }
            ControlFlow::Continue(())
        })
        .expect("recorre");
        seen
    }

    #[test]
    fn walk_levels_goes_from_shallow_to_deep() {
        let (tmp, root) = fixture();
        std::fs::create_dir_all(tmp.path().join("otra/x/y")).expect("dirs");
        std::fs::write(tmp.path().join("otra/x/y/z.txt"), b"x").expect("archivo");
        let seen = levels(&root, "");
        let depths: Vec<_> = seen.iter().map(|p| p.matches('/').count()).collect();
        assert!(depths.is_sorted(), "{seen:?}");
        assert_eq!(seen.len(), 8, "{seen:?}");
        assert!(!seen.iter().any(|p| p.contains("/.") || p.starts_with('.')));
    }

    #[test]
    fn walk_levels_starts_at_a_folder_without_repeating_it() {
        let (tmp, root) = fixture();
        std::fs::create_dir(tmp.path().join("otra")).expect("dir");
        let mut all = levels(&root, "");
        all.sort();
        for first in ["docs/sub", "docs", "otra"] {
            let mut seen = levels(&root, first);
            if first != "otra" {
                assert!(seen[0].starts_with(&format!("{first}/")), "{seen:?}");
            }
            seen.sort();
            assert_eq!(seen, all, "{first}");
        }
        // Si no existe o no es una carpeta, se recorre todo igual.
        for first in ["nada", "docs/nada/x", "docs/a.txt"] {
            let mut seen = levels(&root, first);
            seen.sort();
            assert_eq!(seen, all, "{first}");
        }
    }

    #[test]
    fn walk_levels_skips_windows_system_entries_only_in_the_root() {
        let (_tmp, root) = windows_disk();
        for first in ["", "docs"] {
            let seen = levels(&root, first);
            assert!(seen.contains(&"docs/pagefile.sys".to_owned()));
            assert!(seen.contains(&"docs/$Recycle.Bin/borrado.txt".to_owned()));
            assert!(!seen
                .iter()
                .any(|p| p.starts_with('$') || p.starts_with("pagefile")));
        }
    }

    #[test]
    fn walk_levels_can_stop_before_opening_a_folder() {
        let (_tmp, root) = fixture();
        let mut steps = 0;
        root.walk_levels(&path("docs"), &mut |step| {
            steps += 1;
            assert!(matches!(step, Step::Folder));
            ControlFlow::Break(())
        })
        .expect("recorre");
        assert_eq!(steps, 1);
    }

    /// En un disco que no distingue mayúsculas, la misma carpeta escrita de otra forma.
    #[cfg(windows)]
    #[test]
    fn walk_levels_does_not_repeat_a_folder_with_other_case() {
        let (_tmp, root) = fixture();
        let seen = levels(&root, "DOCS/SUB");
        assert_eq!(seen[0], "docs/sub/b.txt");
        assert_eq!(seen.len(), 4, "{seen:?}");
    }

    #[cfg(unix)]
    mod symlinks {
        use super::*;
        use std::os::unix::fs::symlink;

        #[test]
        fn walk_levels_follows_no_folder_links() {
            let (tmp, root) = fixture();
            let outside = tempfile::tempdir().expect("fuera");
            std::fs::write(outside.path().join("secreto"), b"x").expect("archivo");
            let base = tmp.path();
            symlink("a.txt", base.join("docs/interno")).expect("symlink");
            symlink("docs", base.join("carpeta")).expect("symlink");
            symlink(outside.path(), base.join("externo")).expect("symlink");
            symlink(".discodrilo", base.join("oculto")).expect("symlink");
            symlink("bucle", base.join("bucle")).expect("symlink");
            let expected = [
                "carpeta",
                "docs",
                "docs/a.txt",
                "docs/interno",
                "docs/sub",
                "docs/sub/b.txt",
            ];
            // Por un enlace se empieza en la carpeta real; los malos no llevan a nada.
            for first in ["", "carpeta", "carpeta/sub", "externo", "oculto", "bucle"] {
                let mut seen = levels(&root, first);
                if first == "carpeta/sub" {
                    assert_eq!(seen[0], "docs/sub/b.txt");
                }
                seen.sort();
                assert_eq!(seen, expected, "{first}");
            }
        }

        #[test]
        fn a_linked_folder_is_not_opened_as_a_root() {
            let (tmp, root) = fixture();
            symlink("docs", tmp.path().join("enlace")).expect("symlink");
            for linked in ["enlace", "enlace/sub"] {
                assert!(
                    matches!(root.open_folder(&path(linked)), Err(FsError::NotFound)),
                    "{linked}"
                );
            }
            assert!(!root
                .folder_names()
                .expect("carpetas")
                .contains(&"enlace".to_owned()));
        }

        #[test]
        fn internal_links_work_and_external_ones_are_disabled() {
            let (tmp, root) = fixture();
            let outside = tempfile::tempdir().expect("fuera");
            std::fs::write(outside.path().join("secreto"), b"x").expect("archivo");
            let base = tmp.path();
            symlink("a.txt", base.join("docs/interno")).expect("symlink");
            symlink("sub", base.join("docs/carpeta")).expect("symlink");
            symlink(outside.path().join("secreto"), base.join("docs/externo")).expect("symlink");
            symlink("../../etc/passwd", base.join("docs/relativo")).expect("symlink");
            symlink("no-existe", base.join("docs/roto")).expect("symlink");
            symlink("../.discodrilo/trash/t", base.join("docs/oculto")).expect("symlink");
            symlink("bucle", base.join("docs/bucle")).expect("symlink");

            let entries = root.list(&path("docs")).expect("lista");
            let get = |name: &str| entries.iter().find(|e| e.name == name).expect(name).clone();
            let interno = get("interno");
            assert_eq!(
                (interno.kind, interno.symlink, interno.disabled),
                (EntryKind::File, true, false)
            );
            assert_eq!(get("carpeta").kind, EntryKind::Dir);
            for name in ["externo", "relativo", "roto", "oculto", "bucle"] {
                let e = get(name);
                assert!(e.disabled && e.kind == EntryKind::Other, "{name}: {e:?}");
            }

            // `describe` muestra el enlace deshabilitado; usarlo como carpeta no.
            for name in ["externo", "relativo", "roto", "oculto", "bucle"] {
                let e = root.describe(&path(&format!("docs/{name}"))).expect(name);
                assert!(
                    e.disabled && e.symlink && e.kind == EntryKind::Other,
                    "{name}"
                );
            }
            assert!(root.describe(&path("docs/externo/x")).is_err());
            assert!(root.describe(&path("docs/nada")).is_err());
            assert_eq!(
                root.describe(&path("docs/interno")).expect("interno").kind,
                EntryKind::File
            );

            assert!(root.open_file(&path("docs/interno")).is_ok());
            assert!(root.open_file(&path("docs/carpeta/b.txt")).is_ok());
            for name in ["externo", "relativo", "oculto", "bucle"] {
                assert!(
                    root.open_file(&path(&format!("docs/{name}"))).is_err(),
                    "{name}"
                );
            }

            // El recorrido no entra en el symlink a carpeta ni toca los deshabilitados.
            let mut seen = Vec::new();
            root.walk(&path("docs"), &mut |e| {
                seen.push(e.path.to_string());
                ControlFlow::Continue(())
            })
            .expect("recorre");
            assert!(seen.contains(&"docs/interno".to_owned()));
            assert!(seen.contains(&"docs/carpeta".to_owned()));
            assert!(!seen.iter().any(|p| p.starts_with("docs/carpeta/")));
            assert!(!seen
                .iter()
                .any(|p| p.ends_with("externo") || p.ends_with("oculto")));
        }

        #[test]
        fn links_never_reach_windows_system_entries() {
            let (tmp, root) = windows_disk();
            let base = tmp.path();
            symlink("..", base.join("docs/raiz")).expect("symlink");
            symlink("../$Recycle.Bin", base.join("docs/papelera")).expect("symlink");
            symlink("../pagefile.sys", base.join("docs/memoria")).expect("symlink");
            symlink("$Recycle.Bin", base.join("docs/propia")).expect("symlink");
            // Un enlace con un nombre del sistema en la raíz tampoco se ve.
            symlink("docs", base.join("Config.Msi")).expect("symlink");

            // La raíz del share, vista a través de un enlace.
            let names: Vec<_> = root
                .list(&path("docs/raiz"))
                .expect("lista")
                .into_iter()
                .map(|e| e.name)
                .collect();
            assert_eq!(names, ["docs"]);
            for raw in [
                "docs/raiz/$RECYCLE.BIN",
                "docs/raiz/$Recycle.Bin",
                "docs/raiz/$Recycle.Bin/borrado.txt",
                "docs/raiz/pagefile.sys",
                "docs/raiz/Config.Msi",
                "docs/raiz/Config.Msi/a.txt",
                "docs/papelera/borrado.txt",
            ] {
                let path = path(raw);
                assert!(
                    matches!(root.describe(&path), Err(FsError::NotFound)),
                    "{raw}"
                );
                assert!(
                    matches!(root.open_file(&path), Err(FsError::NotFound)),
                    "{raw}"
                );
            }
            // Los enlaces hacia ellos salen deshabilitados, como hacia lo oculto.
            for raw in ["docs/papelera", "docs/memoria"] {
                assert!(root.describe(&path(raw)).expect(raw).disabled, "{raw}");
                assert!(root.open_file(&path(raw)).is_err(), "{raw}");
            }
            assert!(root.open_file(&path("docs/propia/borrado.txt")).is_ok());
        }

        /// La ruta real de cada enlace, seguido paso a paso (ADR 0024 §14).
        #[test]
        fn links_resolve_to_their_real_path() {
            let (tmp, root) = fixture();
            let base = tmp.path();
            std::fs::create_dir_all(base.join("docs/sub/hondo")).expect("dirs");
            let link = |target: &str, at: &str| symlink(target, base.join(at)).expect("symlink");
            link("sub", "docs/uno");
            link("uno", "docs/dos");
            link("dos/hondo", "docs/tres");
            link("docs/sub/../dos/b.txt", "archivo");
            link("..", "docs/sub/arriba");
            link("../..", "docs/sub/raiz");
            link("../../docs", "docs/sub/ida-y-vuelta");
            link("./sub/.", "docs/puntos");
            link(".discodrilo/../docs/sub", "por-oculto");

            let real = |raw: &str| root.resolve(&path(raw)).expect(raw);
            for (raw, expected) in [
                ("docs/sub/b.txt", "docs/sub/b.txt"),
                ("docs/dos", "docs/sub"),
                ("docs/dos/b.txt", "docs/sub/b.txt"),
                ("docs/tres", "docs/sub/hondo"),
                ("archivo", "docs/sub/b.txt"),
                ("docs/sub/arriba", "docs"),
                ("docs/uno/arriba/a.txt", "docs/a.txt"),
                ("docs/sub/raiz", "."),
                ("docs/sub/raiz/docs/a.txt", "docs/a.txt"),
                ("docs/sub/ida-y-vuelta/a.txt", "docs/a.txt"),
                ("docs/puntos", "docs/sub"),
                ("por-oculto/b.txt", "docs/sub/b.txt"),
            ] {
                assert_eq!(real(raw), Path::new(expected), "{raw}");
            }
        }

        #[test]
        fn bad_links_fail_with_the_right_error() {
            let (tmp, root) = fixture();
            let base = tmp.path();
            let link = |target: &str, at: &str| symlink(target, base.join(at)).expect("symlink");
            // Salir del share y volver a entrar por su nombre tampoco vale.
            let name = base.file_name().and_then(|n| n.to_str()).expect("nombre");
            link(&format!("../../{name}/docs"), "docs/reentra");
            link("../../docs", "docs/fuera");
            link(&base.join("docs").to_string_lossy(), "docs/absoluto");
            link("pong", "docs/ping");
            link("ping", "docs/pong");
            link("no-existe", "docs/roto");
            link("../.discodrilo", "docs/oculto");
            link("a.txt/b.txt", "docs/por-archivo");
            // Cadenas de enlaces en el límite y justo por encima.
            link("sub", "docs/c1");
            for i in 2..=41 {
                link(&format!("c{}", i - 1), &format!("docs/c{i}"));
            }

            for raw in ["reentra", "fuera", "absoluto", "ping", "ping/x", "c41"] {
                let result = root.resolve(&path(&format!("docs/{raw}")));
                assert!(
                    matches!(result, Err(FsError::Forbidden)),
                    "{raw}: {result:?}"
                );
            }
            for raw in ["roto", "roto/x", "oculto", "oculto/trash/t"] {
                let result = root.resolve(&path(&format!("docs/{raw}")));
                assert!(
                    matches!(result, Err(FsError::NotFound)),
                    "{raw}: {result:?}"
                );
            }
            for raw in ["a.txt/x", "por-archivo"] {
                let result = root.resolve(&path(&format!("docs/{raw}")));
                assert!(
                    matches!(result, Err(FsError::NotADirectory)),
                    "{raw}: {result:?}"
                );
            }
            assert_eq!(
                root.resolve(&path("docs/c40")).expect("en el límite"),
                Path::new("docs/sub")
            );
        }

        /// Sustitución de una carpeta por un symlink a `.discodrilo` entre la
        /// resolución y el uso (skill rutas-seguras): nunca se lee lo oculto.
        #[test]
        fn swapping_a_folder_for_a_symlink_never_exposes_hidden_entries() {
            use std::sync::atomic::{AtomicBool, Ordering};
            use std::sync::Arc;
            use std::time::{Duration, Instant};

            let (tmp, root) = fixture();
            let base = tmp.path().to_owned();
            std::fs::write(base.join(".discodrilo/trash/b.txt"), b"OCULTO").expect("archivo");
            let stop = Arc::new(AtomicBool::new(false));
            let swapper = {
                let stop = stop.clone();
                let (sub, real) = (base.join("docs/sub"), base.join("docs/sub-real"));
                std::thread::spawn(move || {
                    while !stop.load(Ordering::Relaxed) {
                        let _ = std::fs::rename(&sub, &real);
                        let _ = symlink("../.discodrilo/trash", &sub);
                        std::thread::yield_now();
                        let _ = std::fs::remove_file(&sub);
                        let _ = std::fs::rename(&real, &sub);
                    }
                })
            };
            let (mut reads, mut lists) = (0, 0);
            // En una máquina cargada pueden no bastar 20 000 intentos para acertar
            // con la carpeta en su sitio: se sigue, con límite, hasta lograrlo.
            let deadline = Instant::now() + Duration::from_secs(30);
            let mut attempts = 0;
            while attempts < 20_000 || ((reads == 0 || lists == 0) && Instant::now() < deadline) {
                attempts += 1;
                if let Ok((mut file, _)) = root.open_file(&path("docs/sub/b.txt")) {
                    let mut content = Vec::new();
                    std::io::Read::read_to_end(&mut file, &mut content).expect("lee");
                    assert_ne!(content, b"OCULTO", "se leyó un archivo oculto");
                    reads += 1;
                }
                if let Ok(entries) = root.list(&path("docs/sub")) {
                    assert!(entries.iter().all(|e| e.name == "b.txt"), "{entries:?}");
                    lists += 1;
                }
            }
            stop.store(true, Ordering::Relaxed);
            swapper.join().expect("hilo");
            // La prueba solo vale si hubo aperturas con éxito durante la carrera.
            assert!(reads > 0 && lists > 0, "lecturas {reads}, listados {lists}");
        }
    }
}
