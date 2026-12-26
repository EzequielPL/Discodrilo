//! Dónde está de verdad cada montaje: en qué dispositivo y en qué carpeta suya (ADR 0034
//! §11). Sirve para distinguir un disco entero de una carpeta y para reconocer la misma
//! carpeta aunque llegue por dos montajes. No sale de Discodrilo: la ruta es del host.
//!
//! Se lee de `/proc/self/mountinfo`. Donde no existe (desarrollo en Windows), cada
//! montaje cuenta como un sitio aparte, sin disco conocido.

use std::path::{Path, PathBuf};

use super::path::SharePath;

const MOUNTINFO: &str = "/proc/self/mountinfo";

#[derive(Debug, Clone, PartialEq, Eq)]
enum Volume {
    /// Número de dispositivo (`mayor:menor`).
    Device(String),
    /// Sin dispositivo conocido: el nombre del montaje.
    Mount(String),
}

/// Carpeta de un volumen. Se comparan componentes enteros: «Foto» no contiene «Fotos».
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Location {
    volume: Volume,
    path: Vec<String>,
}

impl Location {
    /// La carpeta `path` del dispositivo; la raíz si está vacía.
    pub fn on_device(device: &str, path: &str) -> Self {
        Self {
            volume: Volume::Device(device.to_owned()),
            path: path
                .split('/')
                .filter(|name| !name.is_empty())
                .map(str::to_owned)
                .collect(),
        }
    }

    /// Un montaje del que no se sabe el dispositivo.
    pub fn unknown(mount: &str) -> Self {
        Self {
            volume: Volume::Mount(mount.to_owned()),
            path: Vec::new(),
        }
    }

    pub fn join(&self, path: &SharePath) -> Self {
        let mut location = self.clone();
        location.path.extend_from_slice(path.components());
        location
    }

    /// ¿Es la raíz de un dispositivo? Un subvolumen de Btrfs no lo es: ante la duda,
    /// carpeta.
    pub fn is_whole_disk(&self) -> bool {
        matches!(self.volume, Volume::Device(_)) && self.path.is_empty()
    }

    pub fn same_volume(&self, other: &Self) -> bool {
        self.volume == other.volume
    }

    /// Camino desde `outer` hasta aquí: vacío si son la misma carpeta y `None` si no está
    /// dentro.
    pub fn inside(&self, outer: &Self) -> Option<&[String]> {
        if self.volume != outer.volume {
            return None;
        }
        self.path.strip_prefix(outer.path.as_slice())
    }

    /// Sin distinguir mayúsculas, para los discos que no las distinguen.
    pub fn folded(&self) -> Self {
        Self {
            volume: self.volume.clone(),
            path: self.path.iter().map(|name| name.to_lowercase()).collect(),
        }
    }
}

#[derive(Debug)]
struct MountEntry {
    device: String,
    /// Carpeta del dispositivo que se montó.
    root: String,
    point: PathBuf,
}

/// Montajes que ve el proceso.
#[derive(Debug, Default)]
pub struct MountTable(Vec<MountEntry>);

impl MountTable {
    /// Vacía si el sistema no lo informa.
    pub fn read() -> Self {
        std::fs::read(MOUNTINFO)
            .map(|raw| Self::parse(&String::from_utf8_lossy(&raw)))
            .unwrap_or_default()
    }

    /// Cada línea: `id padre mayor:menor raíz punto opciones… - tipo origen opciones`.
    fn parse(raw: &str) -> Self {
        Self(
            raw.lines()
                .filter_map(|line| {
                    let mut fields = line.split(' ').skip(2);
                    let (device, root, point) = (fields.next()?, fields.next()?, fields.next()?);
                    root.starts_with('/').then(|| MountEntry {
                        device: device.to_owned(),
                        root: unescape(root),
                        point: unescape(point).into(),
                    })
                })
                .collect(),
        )
    }

    /// Dónde está `path`, que debe ser una ruta absoluta sin symlinks.
    pub fn locate(&self, path: &Path) -> Option<Location> {
        // El montaje más profundo y, si se montó varias veces ahí, el último.
        let entry = self
            .0
            .iter()
            .filter(|entry| path.starts_with(&entry.point))
            .max_by_key(|entry| entry.point.components().count())?;
        let mut location = Location::on_device(&entry.device, &entry.root);
        for component in path.strip_prefix(&entry.point).ok()?.components() {
            location
                .path
                .push(component.as_os_str().to_str()?.to_owned());
        }
        Some(location)
    }
}

/// El núcleo escribe espacios, tabuladores, saltos de línea y `\` en octal (`\040`).
fn unescape(raw: &str) -> String {
    let mut bytes = Vec::with_capacity(raw.len());
    let mut rest = raw.as_bytes();
    while let Some((&byte, tail)) = rest.split_first() {
        let octal = (byte == b'\\')
            .then(|| tail.get(..3))
            .flatten()
            .and_then(|digits| std::str::from_utf8(digits).ok())
            .and_then(|digits| u8::from_str_radix(digits, 8).ok());
        match octal {
            Some(value) => {
                bytes.push(value);
                rest = &tail[3..];
            }
            None => {
                bytes.push(byte);
                rest = tail;
            }
        }
    }
    String::from_utf8_lossy(&bytes).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Como lo ve un contenedor con `D:\`, `D:\peliculas` y un volumen de Docker.
    const TABLE: &str = r"600 500 0:55 / / rw,relatime master:1 - overlay overlay rw
610 600 0:70 / /shares/Disco\040D rw,noatime - 9p D:\134 rw
611 600 0:70 /peliculas /shares/peliculas rw,noatime - 9p D:\134 rw
612 600 8:48 /docker/volumes/fotos/_data /shares/fotos rw - ext4 /dev/sdd rw
613 600 0:4 net:[4026531840] /run/netns/x rw - nsfs nsfs rw
614 600 8:1 /vieja /shares/usb rw - ext4 /dev/sda1 rw
615 614 8:17 / /shares/usb rw - ext4 /dev/sdb1 rw
";

    fn locate(path: &str) -> Location {
        MountTable::parse(TABLE)
            .locate(Path::new(path))
            .expect("montaje")
    }

    fn path(raw: &str) -> SharePath {
        SharePath::parse(raw).expect("ruta")
    }

    #[test]
    fn finds_the_device_and_folder_of_a_mount() {
        for (mount, device, folder, disk) in [
            ("/shares/Disco D", "0:70", "", true),
            ("/shares/peliculas", "0:70", "peliculas", false),
            ("/shares/fotos", "8:48", "docker/volumes/fotos/_data", false),
            // Montado dos veces en el mismo sitio: se ve el último.
            ("/shares/usb", "8:17", "", true),
            // Una carpeta sin montar es del sistema de archivos que la contiene.
            ("/shares/suelta", "0:55", "shares/suelta", false),
        ] {
            let location = locate(mount);
            assert_eq!(location, Location::on_device(device, folder), "{mount}");
            assert_eq!(location.is_whole_disk(), disk, "{mount}");
        }
        assert!(MountTable::default().locate(Path::new("/shares")).is_none());
    }

    #[test]
    fn recognizes_the_same_folder_through_two_mounts() {
        let (disk, movies) = (locate("/shares/Disco D"), locate("/shares/peliculas"));
        assert_eq!(disk.join(&path("peliculas")), movies);
        assert_eq!(movies.inside(&disk).expect("dentro"), ["peliculas"]);
        assert_eq!(movies.inside(&movies).expect("la misma"), [""; 0]);
        assert!(disk.inside(&movies).is_none());
        // Se comparan nombres enteros.
        assert!(disk.join(&path("peliculas 2")).inside(&movies).is_none());
        // Otro disco.
        assert!(movies.inside(&locate("/shares/usb")).is_none());
        assert!(!movies.same_volume(&locate("/shares/usb")));
    }

    #[test]
    fn an_unknown_mount_is_not_a_disk() {
        let mount = Location::unknown("archivos");
        assert!(!mount.is_whole_disk());
        assert_eq!(
            mount.join(&path("a/b")).inside(&mount.join(&path("a"))),
            Some(["b".to_owned()].as_slice())
        );
        assert!(mount.inside(&Location::unknown("otro")).is_none());
    }

    #[test]
    fn unescapes_octal_codes() {
        assert_eq!(unescape(r"/Disco\040D"), "/Disco D");
        assert_eq!(unescape(r"/a\134b"), r"/a\b");
        assert_eq!(unescape(r"/m\303\272sica"), "/música");
        assert_eq!(unescape(r"/fin\04"), r"/fin\04");
    }
}
