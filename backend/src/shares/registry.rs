//! Montajes de `/shares` y shares conocidos, con su raíz confinada (ADR 0020). Se
//! descubren al arrancar (§4) y el admin los añade o quita sin reiniciar (ADR 0034).
//!
//! Cada operación toma una instantánea ([`SharedRegistry::current`]): lo que ya está en
//! curso termina con ella aunque el registro cambie.

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::{Arc, PoisonError, RwLock};

use crate::db::{self, shares as shares_db};
use crate::filesystem::{self, FsResult, Location, MountTable, SharePath, ShareRoot};
use crate::search::{fold, NameKey};

/// Carpeta directa de `/shares`: normalmente, lo que el host montó en el contenedor.
#[derive(Debug, Clone)]
pub struct Mount {
    pub name: String,
    pub root: Arc<ShareRoot>,
    pub read_only: bool,
    pub location: Location,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Share {
    pub id: String,
    /// Nombre visible: el de la carpeta y, si se repite, también el del disco.
    pub name: String,
    pub mount: String,
    /// Carpeta dentro del montaje; la raíz si se comparte entero.
    pub path: SharePath,
    /// Añadido por el admin. Los quitados solo cuentan para el mantenimiento.
    pub added: bool,
    /// Montado y con su carpeta presente.
    pub available: bool,
    pub read_only: bool,
    pub last_seen_at: String,
    /// Dónde está de verdad. Es del host: no sale de Discodrilo.
    pub location: Location,
}

/// Un disco entero o una carpeta (ADR 0034 §11).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ShareKind {
    Disk,
    Folder,
}

impl ShareKind {
    fn of(location: &Location) -> Self {
        if location.is_whole_disk() {
            Self::Disk
        } else {
            Self::Folder
        }
    }
}

impl Share {
    pub fn kind(&self) -> ShareKind {
        ShareKind::of(&self.location)
    }

    /// Clave en la base de datos.
    pub fn key(mount: &str, path: &SharePath) -> String {
        if path.is_root() {
            mount.to_owned()
        } else {
            format!("{mount}/{path}")
        }
    }

    /// Inversa de [`Share::key`]. `None` si la ruta no es válida.
    fn parse_key(key: &str) -> Option<(String, SharePath)> {
        match key.split_once('/') {
            None => Some((key.to_owned(), SharePath::root())),
            Some((mount, path)) => Some((mount.to_owned(), SharePath::parse(path).ok()?)),
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct Registry {
    mounts: Vec<Mount>,
    /// Todos los conocidos, en el orden en que se muestran.
    shares: Vec<Share>,
    by_id: HashMap<String, usize>,
    roots: HashMap<String, Arc<ShareRoot>>,
}

impl Registry {
    /// Abre los montajes de `root` y las carpetas de los shares conocidos. No añade
    /// ninguno: eso lo decide el admin.
    pub async fn discover(db: &db::Db, root: &Path, now: &str) -> Result<Self, sqlx::Error> {
        let rows = shares_db::list(db).await?;
        let root = root.to_owned();
        let mut registry = tokio::task::spawn_blocking(move || Self::open(&root, rows))
            .await
            .map_err(|e| sqlx::Error::Protocol(e.to_string()))?;
        let present: Vec<&str> = registry
            .shares
            .iter()
            .filter(|share| share.available)
            .map(|share| share.id.as_str())
            .collect();
        shares_db::mark_seen(db, &present, now).await?;
        for share in registry.shares.iter_mut().filter(|share| share.available) {
            share.last_seen_at = now.to_owned();
        }
        tracing::info!(
            mounts = registry.mounts.len(),
            added = registry.all().count(),
            available = registry.all().filter(|share| share.available).count(),
            "shares detectados"
        );
        Ok(registry)
    }

    fn open(root: &Path, rows: Vec<shares_db::ShareRow>) -> Self {
        let names = filesystem::discover_mounts(root).unwrap_or_else(|error| {
            tracing::warn!(%error, "no se pudo leer el directorio de shares");
            Vec::new()
        });
        // La tabla lleva rutas sin symlinks; los montajes nunca lo son.
        let table = MountTable::read();
        let base = root.canonicalize().unwrap_or_else(|_| root.to_owned());
        let mut registry = Self::default();
        for name in names {
            match ShareRoot::open(&root.join(&name)) {
                Ok(dir) => registry.mounts.push(Mount {
                    location: table
                        .locate(&base.join(&name))
                        .unwrap_or_else(|| Location::unknown(&name)),
                    name,
                    read_only: dir.is_read_only(),
                    root: Arc::new(dir),
                }),
                Err(error) => tracing::warn!(%error, mount = %name, "no se pudo abrir el montaje"),
            }
        }
        for row in rows {
            let Some((mount, path)) = Share::parse_key(&row.key) else {
                tracing::warn!(share_id = %row.id, "share con una ruta no válida; se omite");
                continue;
            };
            let opened = registry.mount(&mount).and_then(|mount| {
                mount
                    .open_folder(&path)
                    .inspect_err(
                        |error| tracing::warn!(?error, share = %row.key, "no se pudo abrir el share"),
                    )
                    .ok()
            });
            registry.put(row, mount, path, opened);
        }
        registry.arrange();
        registry
    }

    /// Copia con `row` añadido (o devuelto) y su carpeta recién abierta.
    pub fn with_added(
        &self,
        row: shares_db::ShareRow,
        mount: &str,
        path: SharePath,
        root: Arc<ShareRoot>,
    ) -> Self {
        let mut registry = self.clone();
        registry.put(row, mount.to_owned(), path, Some(root));
        registry.arrange();
        registry
    }

    /// Copia con el share quitado. Su raíz se conserva para el mantenimiento.
    pub fn with_removed(&self, id: &str) -> Self {
        let mut registry = self.clone();
        if let Some(&i) = registry.by_id.get(id) {
            registry.shares[i].added = false;
        }
        registry.arrange();
        registry
    }

    fn put(
        &mut self,
        row: shares_db::ShareRow,
        mount: String,
        path: SharePath,
        root: Option<Arc<ShareRoot>>,
    ) {
        self.shares.retain(|share| share.id != row.id);
        let location = self.locate(&mount, &path);
        self.shares.push(Share {
            id: row.id.clone(),
            name: String::new(),
            mount,
            path,
            added: row.added,
            available: root.is_some(),
            read_only: root.as_ref().is_some_and(|root| root.is_read_only()),
            last_seen_at: row.last_seen_at,
            location,
        });
        match root {
            Some(root) => self.roots.insert(row.id, root),
            None => self.roots.remove(&row.id),
        };
    }

    fn locate(&self, mount: &str, path: &SharePath) -> Location {
        self.mount(mount)
            .map_or_else(|| Location::unknown(mount), |mount| mount.location.clone())
            .join(path)
    }

    /// Recalcula nombres, orden e índice. Mismo orden que el explorador por nombre: sin
    /// distinguir mayúsculas ni acentos y con los números por su valor (ADR 0027 §68,
    /// 0024 §16).
    fn arrange(&mut self) {
        let names = visible_names(&self.shares);
        for (share, name) in self.shares.iter_mut().zip(names) {
            share.name = name;
        }
        self.shares
            .sort_by_cached_key(|share| NameKey::new(&share.name));
        self.by_id = self
            .shares
            .iter()
            .enumerate()
            .map(|(i, share)| (share.id.clone(), i))
            .collect();
    }

    pub fn mounts(&self) -> &[Mount] {
        &self.mounts
    }

    pub fn mount(&self, name: &str) -> Option<&Mount> {
        self.mounts.iter().find(|mount| mount.name == name)
    }

    /// Share añadido. Uno quitado no existe para nadie.
    pub fn get(&self, id: &str) -> Option<&Share> {
        self.known(id).filter(|share| share.added)
    }

    /// Share conocido, aunque se haya quitado.
    pub fn known(&self, id: &str) -> Option<&Share> {
        self.by_id.get(id).map(|&i| &self.shares[i])
    }

    /// Shares añadidos.
    pub fn all(&self) -> impl Iterator<Item = &Share> {
        self.shares.iter().filter(|share| share.added)
    }

    /// Montaje del disco entero en el que está `location`, salvo que sea el propio disco.
    /// Si hay varios, `mount` si es uno de ellos.
    pub fn disk_of(&self, location: &Location, mount: &str) -> Option<&Mount> {
        if location.is_whole_disk() {
            return None;
        }
        let holds =
            |disk: &&Mount| disk.location.is_whole_disk() && disk.location.same_volume(location);
        self.mount(mount)
            .filter(holds)
            .or_else(|| self.mounts.iter().find(holds))
    }

    /// Shares añadidos que contienen a `share`, de fuera adentro, con la ruta de este
    /// dentro de cada uno. Dos que son la misma carpeta no se contienen.
    pub fn containing<'a>(&'a self, share: &'a Share) -> Vec<(&'a Share, &'a [String])> {
        let mut outer: Vec<(&Share, &[String])> = self
            .all()
            .filter_map(|other| Some((other, share.location.inside(&other.location)?)))
            .filter(|(_, path)| !path.is_empty())
            .collect();
        outer.sort_by_key(|(_, path)| std::cmp::Reverse(path.len()));
        outer
    }

    /// Raíz confinada de un share añadido y montado.
    pub fn root(&self, id: &str) -> Option<Arc<ShareRoot>> {
        self.get(id).and_then(|share| self.known_root(&share.id))
    }

    /// Como [`Registry::root`], también si el share se quitó (mantenimiento).
    pub fn known_root(&self, id: &str) -> Option<Arc<ShareRoot>> {
        self.roots.get(id).cloned()
    }

    /// Shares en los que puede trabajar el mantenimiento: montados y escribibles
    /// (`ro` prevalece también para él). Incluye los quitados, que conservan subidas a
    /// medias y operaciones sin conciliar.
    pub fn maintained(&self) -> impl Iterator<Item = (&Share, Arc<ShareRoot>)> {
        self.shares
            .iter()
            .filter(|share| share.available && !share.read_only)
            .filter_map(|share| Some((share, self.known_root(&share.id)?)))
    }
}

impl Mount {
    pub fn kind(&self) -> ShareKind {
        ShareKind::of(&self.location)
    }

    /// Abre una carpeta del montaje como raíz confinada.
    pub fn open_folder(&self, path: &SharePath) -> FsResult<Arc<ShareRoot>> {
        if path.is_root() {
            return Ok(self.root.clone());
        }
        self.root.open_folder(path).map(Arc::new)
    }
}

/// Nombre visible de cada share, en el mismo orden. Un montaje entero usa el suyo; una
/// carpeta, el último componente de su ruta y, si se repite entre los añadidos, también
/// su disco: «Fotos (Disco E)». Si aun así coincide, se numera. No revela rutas a quien
/// no es admin.
fn visible_names(shares: &[Share]) -> Vec<String> {
    let mut names: Vec<String> = shares
        .iter()
        .map(|share| share.path.name().unwrap_or(&share.mount).to_owned())
        .collect();
    let mut uses: HashMap<String, usize> = HashMap::new();
    for (share, name) in shares.iter().zip(&names) {
        if share.added {
            *uses.entry(fold(name)).or_default() += 1;
        }
    }
    let mut used = HashSet::new();
    let mut repeated = Vec::new();
    for (i, share) in shares.iter().enumerate().filter(|(_, share)| share.added) {
        let key = fold(&names[i]);
        if share.path.is_root() || uses[&key] == 1 {
            used.insert(key);
        } else {
            repeated.push(i);
        }
    }
    repeated.sort_by_cached_key(|&i| Share::key(&shares[i].mount, &shares[i].path));
    for i in repeated {
        let qualified = format!("{} ({})", names[i], shares[i].mount);
        let mut name = qualified.clone();
        let mut number = 2;
        while !used.insert(fold(&name)) {
            name = format!("{qualified} {number}");
            number += 1;
        }
        names[i] = name;
    }
    names
}

/// Registro vigente. Los cambios lo sustituyen entero; quien tomó el anterior termina
/// con él.
#[derive(Debug, Clone)]
pub struct SharedRegistry(Arc<Inner>);

#[derive(Debug)]
struct Inner {
    current: RwLock<Arc<Registry>>,
    changes: tokio::sync::Mutex<()>,
}

impl SharedRegistry {
    pub fn new(registry: Registry) -> Self {
        Self(Arc::new(Inner {
            current: RwLock::new(Arc::new(registry)),
            changes: tokio::sync::Mutex::new(()),
        }))
    }

    /// Instantánea del registro. Una operación debe tomar una sola.
    pub fn current(&self) -> Arc<Registry> {
        self.0
            .current
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }

    /// Turno para cambiarlo: se comprueba, se guarda y se sustituye de uno en uno.
    pub(super) async fn lock_changes(&self) -> tokio::sync::MutexGuard<'_, ()> {
        self.0.changes.lock().await
    }

    pub(super) fn replace(&self, registry: Registry) {
        *self
            .0
            .current
            .write()
            .unwrap_or_else(PoisonError::into_inner) = Arc::new(registry);
    }

    /// Marca un share como de solo lectura (o no). Solo para pruebas de integración:
    /// en producción el estado sale del montaje real.
    #[doc(hidden)]
    pub fn set_read_only(&self, id: &str, read_only: bool) {
        let mut registry = (*self.current()).clone();
        if let Some(&i) = registry.by_id.get(id) {
            registry.shares[i].read_only = read_only;
        }
        self.replace(registry);
    }

    /// Sitúa un montaje en la carpeta `path` (la raíz si está vacía) de un dispositivo.
    /// Solo para pruebas de integración, que no pueden montar discos.
    #[doc(hidden)]
    pub fn set_location(&self, mount: &str, device: &str, path: &str) {
        let mut registry = (*self.current()).clone();
        if let Some(mount) = registry.mounts.iter_mut().find(|m| m.name == mount) {
            mount.location = Location::on_device(device, path);
        }
        for i in 0..registry.shares.len() {
            let share = &registry.shares[i];
            registry.shares[i].location = registry.locate(&share.mount, &share.path);
        }
        self.replace(registry);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Registro con shares `(montaje, ruta, añadido)`; su id es su posición.
    fn registry(shares: &[(&str, &str, bool)]) -> Registry {
        let mut registry = Registry::default();
        for (i, (mount, path, added)) in shares.iter().enumerate() {
            let path = SharePath::parse(path).expect("ruta");
            let row = shares_db::ShareRow {
                id: i.to_string(),
                key: Share::key(mount, &path),
                added: *added,
                last_seen_at: String::new(),
            };
            registry.put(row, (*mount).to_owned(), path, None);
        }
        registry.arrange();
        registry
    }

    fn names(added: &[(&str, &str)]) -> Vec<String> {
        let shares: Vec<_> = added.iter().map(|(m, p)| (*m, *p, true)).collect();
        let registry = registry(&shares);
        (0..added.len())
            .map(|i| registry.get(&i.to_string()).expect("share").name.clone())
            .collect()
    }

    #[test]
    fn keys_round_trip() {
        for (key, mount, path) in [
            ("Disco E", "Disco E", ""),
            ("Disco E/Fotos/2024", "Disco E", "Fotos/2024"),
        ] {
            let (parsed, parsed_path) = Share::parse_key(key).expect("clave");
            assert_eq!(
                (parsed.as_str(), parsed_path.to_string().as_str()),
                (mount, path)
            );
            assert_eq!(Share::key(&parsed, &parsed_path), key);
        }
        assert!(Share::parse_key("Disco E/../otro").is_none());
    }

    #[test]
    fn repeated_names_say_their_disk() {
        assert_eq!(
            names(&[("fotos", ""), ("Disco E", "Familia"), ("Disco E", "Fotos")]),
            ["fotos", "Familia", "Fotos (Disco E)"]
        );
        assert_eq!(
            names(&[("Disco D", "Fotos"), ("Disco E", "Fotos")]),
            ["Fotos (Disco D)", "Fotos (Disco E)"]
        );
        // El mismo nombre dos veces en el mismo disco: se numera por la ruta.
        assert_eq!(
            names(&[("Disco E", "b/Fotos"), ("Disco E", "a/Fotos")]),
            ["Fotos (Disco E) 2", "Fotos (Disco E)"]
        );
        // El nombre con disco ya lo usa otra carpeta.
        assert_eq!(
            names(&[
                ("Disco E", "Fotos"),
                ("Disco D", "Fotos"),
                ("Fotos (Disco E)", "")
            ]),
            ["Fotos (Disco E) 2", "Fotos (Disco D)", "Fotos (Disco E)"]
        );
    }

    #[test]
    fn removed_shares_do_not_count() {
        let registry = registry(&[("Disco D", "Fotos", true), ("Disco E", "Fotos", false)]);
        assert_eq!(registry.get("0").expect("añadido").name, "Fotos");
        assert!(registry.get("1").is_none());
        assert!(registry.known("1").is_some());
        assert_eq!(registry.all().count(), 1);
    }
}
