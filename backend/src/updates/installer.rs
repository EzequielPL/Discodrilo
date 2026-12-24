//! Señales entre Discodrilo y el script del host que actualiza el contenedor
//! (`scripts/discodrilo-update.sh`, ADR 0031), en `/data/update`:
//!
//! - `agent`, del script: `ready`, `pinned` (la imagen no es `latest`) o `updating`.
//!   Lo reescribe cada minuto; si es viejo, el script ya no está.
//! - `request`, de Discodrilo: el admin ha pulsado «Actualizar». El script solo mira
//!   que exista, nunca su contenido: desde aquí no se elige imagen ni orden alguna.
//! - `result`, del script: `failed` (se volvió a la versión anterior) o `unchanged`
//!   (la imagen descargada es la misma).
//!
//! Las edades se miden con el reloj del sistema, que es el que pone las fechas de los
//! archivos.

use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::Path;
use std::time::{Duration, SystemTime};

/// Carpeta de las señales dentro de `/data`.
pub const DIR: &str = "update";

/// El script firma cada minuto; se le dan unos cuantos de margen.
const AGENT_ALIVE: Duration = Duration::from_secs(5 * 60);
/// Descargar la imagen y recrear el contenedor puede tardar en un equipo lento.
const UPDATE_LIMIT: Duration = Duration::from_secs(30 * 60);
/// Una petición que nadie recoge en este tiempo se da por fallida. El script tampoco
/// atiende las más viejas.
const REQUEST_LIMIT: Duration = Duration::from_secs(10 * 60);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InstallerState {
    /// No hay script: se actualiza a mano.
    None,
    /// Hay script, pero el contenedor usa una versión fija.
    Pinned,
    Ready,
    Installing,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InstallResult {
    Failed,
    Unchanged,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Installer {
    pub state: InstallerState,
    pub last_result: Option<InstallResult>,
}

/// Lee las señales. Sin la carpeta, o si no se puede leer, no hay script.
pub fn read(data_dir: &Path, now: SystemTime) -> Installer {
    let dir = data_dir.join(DIR);
    let request = signal(&dir.join("request"), now).map(|(_, age)| age);
    let state = match signal(&dir.join("agent"), now) {
        Some((text, age)) if text == "updating" && age < UPDATE_LIMIT => InstallerState::Installing,
        Some((text, age)) if text == "ready" && age < AGENT_ALIVE => InstallerState::Ready,
        Some((text, age)) if text == "pinned" && age < AGENT_ALIVE => InstallerState::Pinned,
        _ => InstallerState::None,
    };
    if state == InstallerState::Installing || request.is_some_and(|age| age < REQUEST_LIMIT) {
        return Installer {
            state: InstallerState::Installing,
            last_result: None,
        };
    }
    let last_result = match signal(&dir.join("result"), now) {
        Some((text, _)) if text == "unchanged" => Some(InstallResult::Unchanged),
        Some((text, _)) if text == "failed" => Some(InstallResult::Failed),
        // Nadie recogió la petición.
        _ => request.map(|_| InstallResult::Failed),
    };
    Installer { state, last_result }
}

/// Deja la petición para el script y olvida el resultado anterior.
pub fn request(data_dir: &Path) -> io::Result<()> {
    let dir = data_dir.join(DIR);
    fs::create_dir_all(&dir)?;
    for name in ["result", "request"] {
        match fs::remove_file(dir.join(name)) {
            Ok(()) => {}
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(error),
        }
    }
    File::create_new(dir.join("request"))?.write_all(b"install\n")
}

/// Contenido y antigüedad de una señal. Una fecha futura cuenta como recién escrita.
fn signal(path: &Path, now: SystemTime) -> Option<(String, Duration)> {
    let file = File::open(path).ok()?;
    let modified = file.metadata().ok()?.modified().ok()?;
    let mut text = String::new();
    file.take(32).read_to_string(&mut text).ok()?;
    let age = now.duration_since(modified).unwrap_or_default();
    Some((text.trim().to_owned(), age))
}

#[cfg(test)]
mod tests {
    use super::*;

    const MINUTE: Duration = Duration::from_secs(60);

    fn write(data: &Path, name: &str, text: &str, age: Duration) {
        let dir = data.join(DIR);
        fs::create_dir_all(&dir).expect("carpeta");
        let mut file = File::create(dir.join(name)).expect("señal");
        file.write_all(text.as_bytes()).expect("contenido");
        file.set_modified(SystemTime::now() - age).expect("fecha");
    }

    fn state(data: &Path) -> (InstallerState, Option<InstallResult>) {
        let installer = read(data, SystemTime::now());
        (installer.state, installer.last_result)
    }

    #[test]
    fn without_a_live_script_there_is_no_installer() {
        let data = tempfile::tempdir().expect("datos");
        assert_eq!(state(data.path()), (InstallerState::None, None));
        write(data.path(), "agent", "ready\n", MINUTE * 6);
        assert_eq!(state(data.path()), (InstallerState::None, None));
        write(data.path(), "agent", "otra cosa", Duration::ZERO);
        assert_eq!(state(data.path()), (InstallerState::None, None));
    }

    #[test]
    fn the_script_announces_its_state() {
        let data = tempfile::tempdir().expect("datos");
        write(data.path(), "agent", "ready\n", MINUTE);
        assert_eq!(state(data.path()), (InstallerState::Ready, None));
        write(data.path(), "agent", "pinned\n", MINUTE);
        assert_eq!(state(data.path()), (InstallerState::Pinned, None));
        // Actualizando no firma cada minuto.
        write(data.path(), "agent", "updating\n", MINUTE * 20);
        assert_eq!(state(data.path()), (InstallerState::Installing, None));
        write(data.path(), "agent", "updating\n", MINUTE * 31);
        assert_eq!(state(data.path()), (InstallerState::None, None));
    }

    #[test]
    fn a_request_waits_for_the_script_and_expires() {
        let data = tempfile::tempdir().expect("datos");
        write(data.path(), "agent", "ready\n", Duration::ZERO);
        write(data.path(), "result", "failed\n", MINUTE);
        assert_eq!(
            state(data.path()),
            (InstallerState::Ready, Some(InstallResult::Failed))
        );
        request(data.path()).expect("petición");
        assert_eq!(state(data.path()), (InstallerState::Installing, None));
        assert!(!data.path().join(DIR).join("result").exists());
        // Repetirla no falla.
        request(data.path()).expect("otra petición");
        write(data.path(), "request", "install\n", MINUTE * 11);
        assert_eq!(
            state(data.path()),
            (InstallerState::Ready, Some(InstallResult::Failed))
        );
    }

    #[test]
    fn the_result_is_reported() {
        let data = tempfile::tempdir().expect("datos");
        write(data.path(), "agent", "ready\n", Duration::ZERO);
        write(data.path(), "result", "unchanged\n", MINUTE);
        assert_eq!(
            state(data.path()),
            (InstallerState::Ready, Some(InstallResult::Unchanged))
        );
    }
}
