//! ZIP en dos pasos (ADR 0019): `POST` valida la selección y deja un id pendiente
//! en memoria, de un solo uso, ligado a la sesión y al share y válido 5 minutos;
//! `GET` revalida permisos y transmite el ZIP.
//!
//! El ZIP se escribe sin compresión con `ZipWriter::new_stream` (ADR 0021) en
//! `spawn_blocking`, y los bytes viajan al cuerpo de la respuesta por un canal
//! acotado (contrapresión). Si el cliente cancela, la escritura falla y el hilo
//! termina. Un error de lectura a mitad de un archivo corta la respuesta con error
//! para que el navegador marque la descarga como fallida (ADR 0024 §3).
//!
//! Límites para no agotar los hilos bloqueantes ni la memoria: como mucho
//! [`MAX_CONCURRENT_ARCHIVES`] ZIP escribiéndose a la vez en el servidor (los demás
//! esperan turno antes de empezar); un cliente que no acepta un bloque en
//! [`SEND_TIMEOUT`] corta su descarga como si hubiera cancelado; cada sesión puede
//! tener [`MAX_PENDING_PER_SESSION`] ids pendientes y el servidor
//! [`MAX_PENDING_TOTAL`].
//!
//! En los nombres del ZIP la `\` se sustituye por `_`: `/` es el único separador y
//! así un extractor de Windows no puede interpretar `\` como carpeta (zip-slip).

use std::collections::{HashMap, HashSet};
use std::io::{self, Read, Write};
use std::ops::ControlFlow;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::task::Poll;

use axum::body::Bytes;
use base64::Engine;
use futures_util::Stream;
use time::{Duration, OffsetDateTime};
use tokio::runtime::Handle;
use tokio::sync::{mpsc, Semaphore};
use zip::write::{SimpleFileOptions, StreamWriter};
use zip::{CompressionMethod, ZipWriter};

use super::CHUNK_SIZE;
use crate::auth::Session;
use crate::db;
use crate::error::{AppError, AppResult};
use crate::filesystem::{EntryKind, FsError, SharePath, ShareRoot};
use crate::permissions::Capability;
use crate::shares;
use crate::AppState;

/// Validez de un id de descarga.
pub const ARCHIVE_TTL: Duration = Duration::minutes(5);
/// Elementos como máximo en una selección.
pub const MAX_ARCHIVE_PATHS: usize = 1000;
/// Bloques en vuelo entre el hilo que escribe y la respuesta.
const CHANNEL_CAPACITY: usize = 8;
/// ZIP escribiéndose a la vez en todo el servidor; el resto espera turno.
pub const MAX_CONCURRENT_ARCHIVES: usize = 8;
/// Tiempo máximo que el cliente puede tardar en aceptar cada bloque.
pub const SEND_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(60);
/// Ids pendientes como máximo por sesión.
pub const MAX_PENDING_PER_SESSION: usize = 20;
/// Ids pendientes como máximo en el servidor.
pub const MAX_PENDING_TOTAL: usize = 1000;

/// Descargas pendientes (solo en memoria; se pierden al reiniciar).
#[derive(Debug, Default)]
pub struct ArchiveStore {
    pending: Mutex<HashMap<String, PendingArchive>>,
}

#[derive(Debug, Clone)]
struct PendingArchive {
    session: String,
    share_id: String,
    paths: Vec<SharePath>,
    name: String,
    expires_at: OffsetDateTime,
}

impl ArchiveStore {
    /// Guarda un id tras purgar los caducados. Devuelve `false` (sin guardarlo) si
    /// la sesión o el servidor ya tienen el máximo de ids pendientes.
    fn insert(&self, id: String, archive: PendingArchive, now: OffsetDateTime) -> bool {
        let mut pending = self.pending.lock().unwrap_or_else(PoisonError::into_inner);
        pending.retain(|_, a| a.expires_at > now);
        let of_session = pending
            .values()
            .filter(|a| a.session == archive.session)
            .count();
        if of_session >= MAX_PENDING_PER_SESSION || pending.len() >= MAX_PENDING_TOTAL {
            return false;
        }
        pending.insert(id, archive);
        true
    }

    /// Consume el id si pertenece a esta sesión y share y no ha caducado. Un id de
    /// otra sesión u otro share no se consume.
    fn take(
        &self,
        id: &str,
        session: &str,
        share_id: &str,
        now: OffsetDateTime,
    ) -> Option<PendingArchive> {
        let mut pending = self.pending.lock().unwrap_or_else(PoisonError::into_inner);
        let found = pending.get(id)?;
        if found.expires_at <= now {
            pending.remove(id);
            return None;
        }
        if found.session != session || found.share_id != share_id {
            return None;
        }
        pending.remove(id)
    }

    /// Descargas pendientes (pruebas y diagnóstico).
    pub fn len(&self) -> usize {
        self.pending
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

/// Respuesta del primer paso.
#[derive(Debug, Clone)]
pub struct ArchiveTicket {
    pub id: String,
    pub expires_at: OffsetDateTime,
    pub name: String,
}

/// Paso 1: valida permisos y rutas y guarda la selección.
pub async fn create(
    state: &AppState,
    session: &Session,
    share_id: &str,
    paths: &[String],
) -> AppResult<ArchiveTicket> {
    let access = shares::access(state, &session.principal, share_id, Capability::Read).await?;
    if paths.is_empty() || paths.len() > MAX_ARCHIVE_PATHS {
        return Err(AppError::invalid(
            "Selecciona entre 1 y 1000 elementos para descargar.",
        ));
    }
    let mut unique: Vec<SharePath> = Vec::with_capacity(paths.len());
    let mut seen = HashSet::new();
    for raw in paths {
        let path = SharePath::parse(raw)?;
        if seen.insert(path.clone()) {
            unique.push(path);
        }
    }
    // Si se pide la raíz, el resto ya está incluido.
    if unique.iter().any(SharePath::is_root) {
        unique = vec![SharePath::root()];
    }
    let checked = unique.clone();
    let single_dir = access
        .run(move |root| {
            let mut single_dir = None;
            for path in &checked {
                let entry = root.describe(path)?;
                if entry.disabled {
                    return Err(FsError::Forbidden);
                }
                single_dir = Some(entry.kind == EntryKind::Dir);
            }
            Ok(checked.len() == 1 && single_dir == Some(true))
        })
        .await?;
    let name = match unique.first().and_then(SharePath::name) {
        Some(dir) if single_dir => format!("{dir}.zip"),
        _ => format!("{}.zip", access.share.name),
    };
    let id = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(db::random_bytes::<32>());
    let now = state.clock.now();
    let expires_at = now + ARCHIVE_TTL;
    let stored = state.archives.insert(
        id.clone(),
        PendingArchive {
            session: session.id_hash.clone(),
            share_id: share_id.to_owned(),
            paths: unique,
            name: name.clone(),
            expires_at,
        },
        now,
    );
    if !stored {
        return Err(AppError::conflict(
            "Demasiadas descargas ZIP pendientes; espera unos minutos.",
        ));
    }
    Ok(ArchiveTicket {
        id,
        expires_at,
        name,
    })
}

/// ZIP en curso: nombre de la descarga y cuerpo.
pub struct ArchiveDownload<S> {
    pub name: String,
    pub body: S,
}

/// Paso 2: revalida permisos, consume el id y empieza a escribir el ZIP en cuanto
/// haya turno (ver [`MAX_CONCURRENT_ARCHIVES`]).
pub async fn start(
    state: &AppState,
    session: &Session,
    share_id: &str,
    archive_id: &str,
) -> AppResult<ArchiveDownload<impl Stream<Item = io::Result<Bytes>> + Send + 'static>> {
    let access = shares::access(state, &session.principal, share_id, Capability::Read).await?;
    let pending = state
        .archives
        .take(archive_id, &session.id_hash, share_id, state.clock.now())
        .ok_or_else(AppError::not_found)?;
    let body = spawn_writer(
        access.root.clone(),
        pending.paths,
        state.archive_slots.clone(),
        SEND_TIMEOUT,
    );
    Ok(ArchiveDownload {
        name: pending.name,
        body,
    })
}

/// Espera turno en `slots`, escribe el ZIP en `spawn_blocking` (con el turno
/// tomado hasta terminar) y devuelve el cuerpo. Si el cliente se va mientras
/// espera, el ZIP no llega a empezar.
///
/// Un error que no sea la cancelación del cliente (lectura a mitad de un archivo,
/// cliente que no acepta un bloque en `send_timeout`) termina el cuerpo con error:
/// el cliente no recibe un ZIP truncado con apariencia de válido. El error se deja
/// en `failure` en vez de enviarse por el canal, que puede estar lleno.
fn spawn_writer(
    root: Arc<ShareRoot>,
    paths: Vec<SharePath>,
    slots: Arc<Semaphore>,
    send_timeout: std::time::Duration,
) -> impl Stream<Item = io::Result<Bytes>> + Send + 'static {
    let (tx, mut rx) = mpsc::channel::<io::Result<Bytes>>(CHANNEL_CAPACITY);
    let failure: Arc<Mutex<Option<io::Error>>> = Arc::default();
    let failed = failure.clone();
    tokio::spawn(async move {
        let permit = tokio::select! {
            permit = slots.acquire_owned() => match permit {
                Ok(permit) => permit,
                Err(_) => return,
            },
            () = tx.closed() => {
                tracing::debug!("el cliente canceló la descarga ZIP antes de empezar");
                return;
            }
        };
        let handle = Handle::current();
        tokio::task::spawn_blocking(move || {
            let writer = ChannelWriter::new(tx.clone(), handle, send_timeout);
            if let Err(error) = write_archive(&root, &paths, writer) {
                if error.kind() == io::ErrorKind::BrokenPipe {
                    tracing::debug!("el cliente canceló la descarga ZIP");
                } else {
                    tracing::warn!(%error, "descarga ZIP interrumpida");
                    *failed.lock().unwrap_or_else(PoisonError::into_inner) = Some(error);
                }
            }
            // El turno se libera antes de cerrar el canal: cuando el cuerpo termina,
            // ya está libre. El canal se cierra después de guardar el error: el
            // cuerpo lo ve al cerrarse.
            drop(permit);
            drop(tx);
        });
    });
    futures_util::stream::poll_fn(move |cx| match rx.poll_recv(cx) {
        Poll::Ready(None) => Poll::Ready(
            failure
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .take()
                .map(Err),
        ),
        other => other,
    })
}

/// Escribe el ZIP de la selección. Un archivo va en la raíz del ZIP con su nombre;
/// una carpeta, con su árbol relativo a su carpeta padre (la raíz del share, con
/// su contenido directamente). Lo que ya no existe se omite. La `\` de los nombres
/// pasa a `_`; si dos nombres coinciden (en la raíz del ZIP o por esa sustitución)
/// el segundo recibe un sufijo ` (1)`.
pub fn write_archive<W: Write>(root: &ShareRoot, items: &[SharePath], out: W) -> io::Result<W> {
    let mut zip = ArchiveWriter::new(out);
    let mut used = HashSet::new();
    for item in items {
        let entry = match root.entry(item) {
            Ok(entry) if !entry.disabled => entry,
            Ok(_) | Err(FsError::NotFound | FsError::Forbidden) => continue,
            Err(error) => return Err(fs_to_io(error)),
        };
        match entry.kind {
            EntryKind::File => {
                let name = unique_name("", &entry.name, true, &mut used);
                add_file(&mut zip, root, item, &name)?;
            }
            EntryKind::Dir => {
                let base = if item.is_root() {
                    String::new()
                } else {
                    let name = unique_name("", &entry.name, false, &mut used);
                    zip.add_dir(&name, entry.modified)?;
                    name
                };
                // Nombre en el ZIP de cada carpeta recorrida (el recorrido visita
                // una carpeta antes que su contenido).
                let mut dirs: HashMap<SharePath, String> = HashMap::new();
                dirs.insert(item.clone(), base);
                let mut failure = None;
                let walked = root.walk(item, &mut |child| {
                    // Los symlinks a carpetas no se recorren ni se incluyen.
                    if child.symlink && child.kind == EntryKind::Dir {
                        return ControlFlow::Continue(());
                    }
                    let Some(parent) = child.path.parent().and_then(|p| dirs.get(&p)) else {
                        return ControlFlow::Continue(());
                    };
                    let is_file = child.kind == EntryKind::File;
                    let name = unique_name(parent, &child.name, is_file, &mut used);
                    let result = match child.kind {
                        EntryKind::Dir => {
                            let added = zip.add_dir(&name, child.modified);
                            dirs.insert(child.path.clone(), name);
                            added
                        }
                        EntryKind::File => add_file(&mut zip, root, &child.path, &name),
                        EntryKind::Other => Ok(()),
                    };
                    match result {
                        Ok(()) => ControlFlow::Continue(()),
                        Err(error) => {
                            failure = Some(error);
                            ControlFlow::Break(())
                        }
                    }
                });
                if let Some(error) = failure {
                    return Err(error);
                }
                match walked {
                    Ok(()) | Err(FsError::NotFound) => {}
                    Err(error) => return Err(fs_to_io(error)),
                }
            }
            EntryKind::Other => {}
        }
    }
    zip.finish()
}

fn add_file<W: Write>(
    zip: &mut ArchiveWriter<W>,
    root: &ShareRoot,
    path: &SharePath,
    name: &str,
) -> io::Result<()> {
    let (mut file, entry) = match root.open_file(path) {
        Ok(opened) => opened,
        // Desapareció o dejó de ser accesible desde el paso 1: se omite.
        Err(FsError::NotFound | FsError::Forbidden | FsError::IsADirectory) => return Ok(()),
        Err(error) => return Err(fs_to_io(error)),
    };
    zip.add_file(name, entry.size.unwrap_or(0), entry.modified, &mut file)
}

fn fs_to_io(error: FsError) -> io::Error {
    match error {
        FsError::Io(error) => error,
        other => io::Error::other(format!("{other:?}")),
    }
}

/// Nombre libre en el ZIP para `name` dentro de `parent` (`""` es la raíz del
/// ZIP), con la `\` sustituida por `_`: `a.txt`, `a (1).txt`, `a (2).txt`…
/// Archivos y carpetas comparten espacio de nombres.
fn unique_name(parent: &str, name: &str, is_file: bool, used: &mut HashSet<String>) -> String {
    let name = zip_component(name);
    let (stem, ext) = match name.rsplit_once('.') {
        Some((stem, ext)) if is_file && !stem.is_empty() => (stem, Some(ext)),
        _ => (name.as_str(), None),
    };
    let join = |last: &str| {
        if parent.is_empty() {
            last.to_owned()
        } else {
            format!("{parent}/{last}")
        }
    };
    let mut candidate = join(&name);
    let mut n = 1;
    while !used.insert(candidate.clone()) {
        candidate = match ext {
            Some(ext) => join(&format!("{stem} ({n}).{ext}")),
            None => join(&format!("{stem} ({n})")),
        };
        n += 1;
    }
    candidate
}

/// Nombre tal como va en el ZIP: `\` → `_` (`/` es el único separador).
fn zip_component(name: &str) -> String {
    name.replace('\\', "_")
}

/// Escritor de ZIP sin compresión sobre un `Write` sin `Seek`.
///
/// Si se suelta sin `finish` (error a mitad), el escritor interno queda anulado
/// antes de que `ZipWriter` intente cerrar el archivo al soltarse, para que el
/// cliente nunca reciba un directorio central que haga parecer válido un ZIP
/// incompleto.
pub struct ArchiveWriter<W: Write> {
    aborted: Arc<AtomicBool>,
    zip: Option<ZipWriter<StreamWriter<Abortable<W>>>>,
}

impl<W: Write> ArchiveWriter<W> {
    pub fn new(out: W) -> Self {
        let aborted = Arc::new(AtomicBool::new(false));
        let inner = Abortable {
            inner: out,
            aborted: aborted.clone(),
        };
        Self {
            aborted,
            zip: Some(ZipWriter::new_stream(inner)),
        }
    }

    fn zip(&mut self) -> io::Result<&mut ZipWriter<StreamWriter<Abortable<W>>>> {
        self.zip
            .as_mut()
            .ok_or_else(|| io::Error::other("ZIP ya cerrado"))
    }

    fn options(size: u64, modified: Option<OffsetDateTime>) -> SimpleFileOptions {
        let mut options = SimpleFileOptions::default()
            .compression_method(CompressionMethod::Stored)
            .large_file(size >= u64::from(u32::MAX));
        if let Some(at) = modified.and_then(zip_time) {
            options = options.last_modified_time(at);
        }
        options
    }

    /// Añade una carpeta. Como en [`ArchiveWriter::add_file`], la `\` pasa a `_`.
    pub fn add_dir(&mut self, name: &str, modified: Option<OffsetDateTime>) -> io::Result<()> {
        let options = Self::options(0, modified);
        self.zip()?
            .add_directory(format!("{}/", zip_component(name)), options)
            .map_err(io::Error::from)
    }

    /// Añade un archivo copiando `reader` hasta el final. `size` (de `stat`) decide
    /// si la entrada necesita ZIP64. `name` usa `/` como separador; cualquier `\`
    /// pasa a `_` para que un extractor de Windows no la tome por carpeta.
    pub fn add_file(
        &mut self,
        name: &str,
        size: u64,
        modified: Option<OffsetDateTime>,
        reader: &mut dyn Read,
    ) -> io::Result<()> {
        let options = Self::options(size, modified);
        let zip = self.zip()?;
        zip.start_file(zip_component(name), options)
            .map_err(io::Error::from)?;
        io::copy(reader, zip)?;
        Ok(())
    }

    /// Escribe el directorio central y devuelve el escritor, ya vaciado.
    pub fn finish(mut self) -> io::Result<W> {
        let zip = self
            .zip
            .take()
            .ok_or_else(|| io::Error::other("ZIP ya cerrado"))?;
        let mut inner = zip.finish().map_err(io::Error::from)?.into_inner();
        inner.flush()?;
        Ok(inner.inner)
    }
}

impl<W: Write> Drop for ArchiveWriter<W> {
    fn drop(&mut self) {
        if self.zip.is_some() {
            self.aborted.store(true, Ordering::Relaxed);
        }
    }
}

/// `Write` que deja de aceptar datos al abortar.
struct Abortable<W> {
    inner: W,
    aborted: Arc<AtomicBool>,
}

impl<W: Write> Write for Abortable<W> {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        if self.aborted.load(Ordering::Relaxed) {
            return Err(io::Error::other("ZIP abortado"));
        }
        self.inner.write(buf)
    }

    fn flush(&mut self) -> io::Result<()> {
        if self.aborted.load(Ordering::Relaxed) {
            return Err(io::Error::other("ZIP abortado"));
        }
        self.inner.flush()
    }
}

fn zip_time(at: OffsetDateTime) -> Option<zip::DateTime> {
    let at = at.to_offset(time::UtcOffset::UTC);
    let year = u16::try_from(at.year()).ok()?;
    zip::DateTime::from_date_and_time(
        year,
        u8::from(at.month()),
        at.day(),
        at.hour(),
        at.minute(),
        at.second(),
    )
    .ok()
}

/// Envía los bytes por el canal en bloques de [`CHUNK_SIZE`]. Es bloqueante (solo
/// desde un hilo fuera del executor) y cada envío espera como mucho `timeout`.
struct ChannelWriter {
    tx: mpsc::Sender<io::Result<Bytes>>,
    handle: Handle,
    timeout: std::time::Duration,
    buf: Vec<u8>,
}

impl ChannelWriter {
    fn new(
        tx: mpsc::Sender<io::Result<Bytes>>,
        handle: Handle,
        timeout: std::time::Duration,
    ) -> Self {
        Self {
            tx,
            handle,
            timeout,
            buf: Vec::with_capacity(CHUNK_SIZE),
        }
    }

    fn send(&mut self) -> io::Result<()> {
        if self.buf.is_empty() {
            return Ok(());
        }
        let chunk = std::mem::replace(&mut self.buf, Vec::with_capacity(CHUNK_SIZE));
        let sent = self.handle.block_on(tokio::time::timeout(
            self.timeout,
            self.tx.send(Ok(Bytes::from(chunk))),
        ));
        match sent {
            Ok(Ok(())) => Ok(()),
            Ok(Err(_)) => Err(io::Error::new(
                io::ErrorKind::BrokenPipe,
                "el cliente cerró la conexión",
            )),
            Err(_) => Err(io::Error::new(
                io::ErrorKind::TimedOut,
                "el cliente no acepta la descarga",
            )),
        }
    }
}

impl Write for ChannelWriter {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        let room = CHUNK_SIZE - self.buf.len();
        let n = buf.len().min(room);
        self.buf.extend_from_slice(&buf[..n]);
        if self.buf.len() >= CHUNK_SIZE {
            self.send()?;
        }
        Ok(n)
    }

    fn flush(&mut self) -> io::Result<()> {
        self.send()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;
    use zip::ZipArchive;

    /// Solo `Write`, como el cuerpo de una respuesta.
    struct OnlyWrite<'a>(&'a mut Vec<u8>);

    impl Write for OnlyWrite<'_> {
        fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
            self.0.write(buf)
        }
        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    fn names(bytes: Vec<u8>) -> Vec<String> {
        let archive = ZipArchive::new(Cursor::new(bytes)).expect("ZIP legible");
        let mut names: Vec<String> = archive
            .file_names()
            .map(|n| n.expect("nombre").into_owned())
            .collect();
        names.sort();
        names
    }

    fn fixture() -> (tempfile::TempDir, ShareRoot) {
        let tmp = tempfile::tempdir().expect("tmp");
        let base = tmp.path();
        std::fs::create_dir_all(base.join("fotos/2024/vacio")).expect("dirs");
        std::fs::create_dir_all(base.join("otra")).expect("dirs");
        std::fs::create_dir_all(base.join(".discodrilo")).expect("dirs");
        std::fs::write(base.join("fotos/a.jpg"), b"aaa").expect("archivo");
        std::fs::write(base.join("fotos/.oculto"), b"x").expect("archivo");
        std::fs::write(base.join("fotos/2024/b.jpg"), b"bb").expect("archivo");
        std::fs::write(base.join("otra/a.jpg"), b"otro").expect("archivo");
        std::fs::write(base.join(".discodrilo/x"), b"x").expect("archivo");
        let root = ShareRoot::open(base).expect("abre");
        (tmp, root)
    }

    fn path(raw: &str) -> SharePath {
        SharePath::parse(raw).expect("ruta")
    }

    #[test]
    fn writes_folders_files_and_disambiguates() {
        let (_tmp, root) = fixture();
        let mut out = Vec::new();
        write_archive(
            &root,
            &[
                path("fotos"),
                path("fotos/a.jpg"),
                path("otra/a.jpg"),
                path("nada"),
            ],
            OnlyWrite(&mut out),
        )
        .expect("ZIP");
        assert_eq!(
            names(out.clone()),
            [
                "a (1).jpg",
                "a.jpg",
                "fotos/",
                "fotos/2024/",
                "fotos/2024/b.jpg",
                "fotos/2024/vacio/",
                "fotos/a.jpg"
            ]
        );
        let mut archive = ZipArchive::new(Cursor::new(out)).expect("ZIP");
        let mut text = String::new();
        archive
            .by_name("a (1).jpg")
            .expect("entrada")
            .read_to_string(&mut text)
            .expect("lee");
        assert_eq!(text, "otro");
        let stored = archive.by_name("fotos/2024/b.jpg").expect("entrada");
        assert_eq!(stored.compression(), CompressionMethod::Stored);
    }

    #[test]
    fn root_is_relative_to_share_and_excludes_hidden() {
        let (_tmp, root) = fixture();
        let mut out = Vec::new();
        write_archive(&root, &[SharePath::root()], OnlyWrite(&mut out)).expect("ZIP");
        let names = names(out);
        assert!(names.contains(&"fotos/2024/b.jpg".to_owned()));
        assert!(names.contains(&"otra/a.jpg".to_owned()));
        assert!(!names
            .iter()
            .any(|n| n.contains(".oculto") || n.contains(".discodrilo")));
    }

    #[test]
    fn unique_names() {
        let mut used = HashSet::new();
        assert_eq!(unique_name("", "a.txt", true, &mut used), "a.txt");
        assert_eq!(unique_name("", "a.txt", true, &mut used), "a (1).txt");
        assert_eq!(unique_name("", "a.txt", true, &mut used), "a (2).txt");
        assert_eq!(unique_name("", "a.txt", false, &mut used), "a.txt (1)");
        assert_eq!(unique_name("", "x", false, &mut used), "x");
        assert_eq!(unique_name("", "x", false, &mut used), "x (1)");
        // Dentro de una carpeta y con `\`.
        assert_eq!(unique_name("d", "a.txt", true, &mut used), "d/a.txt");
        assert_eq!(unique_name("d", r"a\b.txt", true, &mut used), "d/a_b.txt");
        assert_eq!(
            unique_name("d", "a_b.txt", true, &mut used),
            "d/a_b (1).txt"
        );
        assert_eq!(unique_name("", r"..\..\x", false, &mut used), ".._.._x");
    }

    #[test]
    fn writer_replaces_backslashes() {
        let mut out = Vec::new();
        let mut zip = ArchiveWriter::new(OnlyWrite(&mut out));
        zip.add_dir(r"c\d", None).expect("carpeta");
        zip.add_file(r"c\d/..\..\x.txt", 1, None, &mut &b"x"[..])
            .expect("entrada");
        zip.finish().expect("cierra");
        assert_eq!(names(out), ["c_d/", "c_d/.._.._x.txt"]);
    }

    /// ADR 0016: un nombre con `\` (solo se puede crear en Unix) va con `_` y no
    /// choca con un `_` real.
    #[cfg(unix)]
    #[test]
    fn backslash_names_in_tree() {
        let (tmp, root) = fixture();
        std::fs::create_dir_all(tmp.path().join(r"otra/x\y")).expect("dirs");
        std::fs::write(tmp.path().join(r"otra/x\y/z.txt"), b"z").expect("archivo");
        std::fs::write(tmp.path().join(r"otra/a\b.txt"), b"1").expect("archivo");
        std::fs::write(tmp.path().join("otra/a_b.txt"), b"2").expect("archivo");
        let mut out = Vec::new();
        write_archive(
            &root,
            &[path("otra"), path(r"otra/a\b.txt")],
            OnlyWrite(&mut out),
        )
        .expect("ZIP");
        let names = names(out);
        assert!(names.iter().all(|n| !n.contains('\\')), "{names:?}");
        for expected in ["otra/x_y/", "otra/x_y/z.txt", "a_b.txt"] {
            assert!(
                names.contains(&expected.to_owned()),
                "{expected}: {names:?}"
            );
        }
        assert!(names.contains(&"otra/a_b.txt".to_owned()));
        assert!(names.contains(&"otra/a_b (1).txt".to_owned()));
    }

    /// ADR 0021: más de 65 535 entradas (archivos sintéticos en memoria).
    #[test]
    fn more_than_65535_entries() {
        let mut out = Vec::new();
        let mut zip = ArchiveWriter::new(OnlyWrite(&mut out));
        for i in 0..70_000 {
            zip.add_file(&format!("carpeta/{i}.txt"), 1, None, &mut &b"x"[..])
                .expect("entrada");
        }
        zip.finish().expect("cierra");
        let archive = ZipArchive::new(Cursor::new(out)).expect("ZIP legible");
        assert_eq!(archive.len(), 70_000);
    }

    /// Un error de lectura a mitad deja un ZIP sin directorio central.
    #[test]
    fn read_error_does_not_produce_a_valid_zip() {
        struct Failing(usize);
        impl Read for Failing {
            fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
                if self.0 == 0 {
                    return Err(io::Error::other("disco"));
                }
                self.0 -= 1;
                buf[0] = b'x';
                Ok(1)
            }
        }
        let mut out = Vec::new();
        {
            let mut zip = ArchiveWriter::new(OnlyWrite(&mut out));
            zip.add_file("bien.txt", 2, None, &mut &b"ok"[..])
                .expect("entrada");
            let error = zip.add_file("mal.bin", 10, None, &mut Failing(3));
            assert!(error.is_err());
            // Se suelta sin `finish`.
        }
        assert!(ZipArchive::new(Cursor::new(out)).is_err());
    }

    /// ADR 0021: si el cliente cancela, la escritura falla y el hilo termina.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn closed_channel_stops_the_writer() {
        let handle = Handle::current();
        tokio::task::spawn_blocking(move || {
            let (_tmp, root) = fixture();
            let (tx, rx) = mpsc::channel(1);
            drop(rx);
            let writer = ChannelWriter::new(tx, handle.clone(), SEND_TIMEOUT);
            let Err(error) = write_archive(&root, &[SharePath::root()], writer) else {
                panic!("el canal estaba cerrado");
            };
            assert_eq!(error.kind(), io::ErrorKind::BrokenPipe);

            let (tx, rx) = mpsc::channel(1);
            drop(rx);
            let mut zip = ArchiveWriter::new(ChannelWriter::new(tx, handle, SEND_TIMEOUT));
            let mut big = io::repeat(0).take(10 * CHUNK_SIZE as u64);
            assert!(zip
                .add_file("x", 10 * CHUNK_SIZE as u64, None, &mut big)
                .is_err());
        })
        .await
        .expect("hilo");
    }

    /// Un cliente que no acepta un bloque en el plazo corta la escritura.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn stalled_client_times_out() {
        let handle = Handle::current();
        let (tx, _rx) = mpsc::channel(1);
        let error = tokio::task::spawn_blocking(move || {
            let mut writer = ChannelWriter::new(tx, handle, std::time::Duration::from_millis(50));
            // El primer bloque cabe en el canal; el segundo espera y caduca.
            writer.write_all(&[0; CHUNK_SIZE]).expect("primer bloque");
            writer.write_all(&[0; CHUNK_SIZE]).expect_err("sin espacio")
        })
        .await
        .expect("hilo");
        assert_eq!(error.kind(), io::ErrorKind::TimedOut);
    }

    fn big_share() -> (tempfile::TempDir, ShareRoot) {
        let tmp = tempfile::tempdir().expect("tmp");
        // Más bloques de los que caben en el canal.
        let data = vec![7u8; (CHANNEL_CAPACITY + 4) * CHUNK_SIZE];
        std::fs::write(tmp.path().join("grande.bin"), data).expect("archivo");
        let root = ShareRoot::open(tmp.path()).expect("abre");
        (tmp, root)
    }

    async fn collect(body: impl Stream<Item = io::Result<Bytes>>) -> (Vec<u8>, Option<io::Error>) {
        use futures_util::StreamExt;
        let mut body = std::pin::pin!(body);
        let mut bytes = Vec::new();
        while let Some(chunk) = body.next().await {
            match chunk {
                Ok(chunk) => bytes.extend_from_slice(&chunk),
                Err(error) => {
                    assert!(body.next().await.is_none(), "el error es lo último");
                    return (bytes, Some(error));
                }
            }
        }
        (bytes, None)
    }

    /// Con un cliente lento el cuerpo termina con error, no con un ZIP truncado
    /// que parezca completo, y el turno se libera.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn stalled_body_ends_with_error_and_frees_the_slot() {
        let (_tmp, root) = big_share();
        let root = Arc::new(root);
        let slots = Arc::new(Semaphore::new(1));
        let body = spawn_writer(
            root,
            vec![SharePath::root()],
            slots.clone(),
            std::time::Duration::from_millis(50),
        );
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        let (bytes, error) = collect(body).await;
        assert_eq!(
            error.expect("termina con error").kind(),
            io::ErrorKind::TimedOut
        );
        assert!(ZipArchive::new(Cursor::new(bytes)).is_err());
        let _permit = tokio::time::timeout(std::time::Duration::from_secs(5), slots.acquire())
            .await
            .expect("turno liberado");
    }

    /// Sin turno libre el ZIP espera; al liberarse uno, se escribe entero.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn writer_waits_for_a_slot() {
        let (_tmp, root) = big_share();
        let root = Arc::new(root);
        let slots = Arc::new(Semaphore::new(1));
        let held = slots.clone().acquire_owned().await.expect("turno");
        let body = spawn_writer(root, vec![SharePath::root()], slots.clone(), SEND_TIMEOUT);
        let mut body = Box::pin(body);
        let waited = tokio::time::timeout(
            std::time::Duration::from_millis(200),
            futures_util::StreamExt::next(&mut body),
        )
        .await;
        assert!(waited.is_err(), "no empieza sin turno");
        drop(held);
        let (bytes, error) = collect(body).await;
        assert!(error.is_none());
        assert_eq!(names(bytes), ["grande.bin"]);
        assert_eq!(slots.available_permits(), 1);
    }

    #[test]
    fn store_is_single_use_and_bound_to_session_and_share() {
        let store = ArchiveStore::default();
        let now = OffsetDateTime::UNIX_EPOCH;
        let pending = PendingArchive {
            session: "s1".into(),
            share_id: "sh".into(),
            paths: vec![],
            name: "x.zip".into(),
            expires_at: now + ARCHIVE_TTL,
        };
        assert!(store.insert("id".into(), pending.clone(), now));
        assert!(store.take("id", "s2", "sh", now).is_none());
        assert!(store.take("id", "s1", "otro", now).is_none());
        assert!(store.take("id", "s1", "sh", now).is_some());
        assert!(store.take("id", "s1", "sh", now).is_none());

        store.insert("id".into(), pending.clone(), now);
        assert!(store.take("id", "s1", "sh", now + ARCHIVE_TTL).is_none());
        assert!(store.is_empty());

        // Insertar purga los caducados.
        store.insert("viejo".into(), pending.clone(), now);
        store.insert("nuevo".into(), pending, now + ARCHIVE_TTL);
        assert_eq!(store.len(), 1);
    }

    #[test]
    fn store_caps_pending_ids_per_session_and_total() {
        let store = ArchiveStore::default();
        let now = OffsetDateTime::UNIX_EPOCH;
        let pending = |session: &str, expires_at| PendingArchive {
            session: session.into(),
            share_id: "sh".into(),
            paths: vec![],
            name: "x.zip".into(),
            expires_at,
        };
        let later = now + ARCHIVE_TTL;
        for i in 0..MAX_PENDING_PER_SESSION {
            assert!(store.insert(format!("a{i}"), pending("s1", later), now));
        }
        assert!(!store.insert("extra".into(), pending("s1", later), now));
        assert!(store.insert("otra".into(), pending("s2", later), now));
        // Consumir uno deja hueco.
        assert!(store.take("a0", "s1", "sh", now).is_some());
        assert!(store.insert("extra".into(), pending("s1", later), now));

        // Total del servidor.
        let store = ArchiveStore::default();
        for i in 0..MAX_PENDING_TOTAL {
            assert!(store.insert(format!("{i}"), pending(&format!("s{i}"), later), now));
        }
        assert!(!store.insert("x".into(), pending("nueva", later), now));
        // Los caducados se purgan antes de comprobar el límite.
        assert!(store.insert("x".into(), pending("nueva", later + ARCHIVE_TTL), later));
        assert_eq!(store.len(), 1);
    }

    /// ADR 0021: entrada mayor de 4 GiB (ZIP64). Pesado: `cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn entry_larger_than_4_gib() {
        const SIZE: u64 = (4 << 30) + (512 << 20);
        let tmp = tempfile::NamedTempFile::new().expect("tmp");
        {
            let file = io::BufWriter::with_capacity(1 << 20, tmp.reopen().expect("abre"));
            let mut zip = ArchiveWriter::new(file);
            zip.add_file("grande.bin", SIZE, None, &mut io::repeat(0).take(SIZE))
                .expect("grande");
            zip.add_file("pequeno.txt", 3, None, &mut &b"fin"[..])
                .expect("pequeño");
            zip.finish().expect("cierra");
        }
        let mut archive =
            ZipArchive::new(std::fs::File::open(tmp.path()).expect("abre")).expect("ZIP64");
        assert_eq!(archive.by_name("grande.bin").expect("entrada").size(), SIZE);
        let mut text = String::new();
        archive
            .by_name("pequeno.txt")
            .expect("entrada")
            .read_to_string(&mut text)
            .expect("lee");
        assert_eq!(text, "fin");
    }
}
