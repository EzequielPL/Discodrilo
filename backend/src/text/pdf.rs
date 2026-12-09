//! Texto de PDF en un subproceso aislado (ADR 0022, sustituido en parte por el
//! ADR 0029).
//!
//! `pdf-extract` puede desbordar la pila (un Form XObject que se llama a sí mismo),
//! ejecutar sin fin (XObject anidados en abanico) o agotar la memoria (bombas de
//! descompresión). Nada de eso se puede acotar desde dentro del proceso del servidor,
//! así que cada extracción corre en un hijo efímero del mismo binario:
//!
//! 1. **Subproceso**: `discodrilo __extract-pdf` ([`SUBCOMMAND`], sin documentar), con
//!    el entorno vacío, los bytes del PDF por stdin y el texto por stdout. El hijo
//!    se limita a sí mismo al arrancar (ver [`super::pdf_child`]): memoria, CPU, sin
//!    archivos nuevos y sin core; en Linux, además, muere con el padre.
//! 2. **Tiempo**: [`TIMEOUT`] en total; si se agota, el hijo se mata.
//! 3. **Concurrencia**: como mucho [`MAX_CONCURRENT`] hijos a la vez en todo el
//!    servidor; el turno se libera siempre (fin, muerte o petición cancelada).
//! 4. **Salida acotada**: se leen como mucho [`MAX_OUTPUT_BYTES`] + 1 bytes; más se
//!    trunca a 1 MB y se avisa (ADR 0009, 0022 §4).
//!
//! El código de salida distingue PDF cifrado, sin texto y dañado; cualquier otra
//! terminación (señal, código desconocido, tiempo agotado, pila, memoria) es
//! `UNSUPPORTED_FILE_TYPE` genérico. El stderr del hijo nunca llega al cliente.

use std::path::PathBuf;
use std::process::{ExitStatus, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};
use tokio::sync::Semaphore;

use super::{MAX_INPUT_BYTES, MAX_OUTPUT_BYTES};
use crate::error::{AppError, AppResult, ErrorCode};
use crate::AppState;

/// Subcomando oculto que ejecuta el hijo (`main.rs` lo despacha antes que nada).
pub const SUBCOMMAND: &str = "__extract-pdf";
/// Extracciones PDF simultáneas en todo el servidor.
pub const MAX_CONCURRENT: usize = 1;
/// Tiempo máximo de una extracción, desde que arranca el hijo hasta que termina.
pub const TIMEOUT: Duration = Duration::from_secs(10);
/// Bytes de stderr del hijo que se guardan para el log de depuración.
const STDERR_BYTES: u64 = 4 * 1024;

/// Códigos de salida del hijo. Cualquier otro valor (o una señal) es un fallo
/// genérico.
pub mod exit {
    pub const OK: u8 = 0;
    pub const ENCRYPTED: u8 = 20;
    pub const NO_TEXT: u8 = 21;
    pub const DAMAGED: u8 = 22;
}

/// Firma de un PDF al principio del contenido (no se mira la extensión).
pub fn is_pdf(bytes: &[u8]) -> bool {
    bytes.starts_with(b"%PDF-")
}

/// Lanzador de extracciones: ejecutable, turnos y cuenta de hijos vivos.
#[derive(Debug)]
pub struct Extractor {
    /// Ejecutable del hijo: el propio binario. Las pruebas de integración fijan el
    /// del servidor (`CARGO_BIN_EXE_discodrilo`), porque el suyo es el de la prueba.
    program: Option<PathBuf>,
    slots: Semaphore,
    running: AtomicUsize,
    peak: AtomicUsize,
}

impl Extractor {
    pub fn new(program: PathBuf) -> Self {
        Self::with_program(Some(program))
    }

    /// Con el ejecutable en curso (`std::env::current_exe`).
    pub fn from_current_exe() -> Self {
        let program = std::env::current_exe()
            .map_err(|error| {
                tracing::warn!(%error, "no se conoce el ejecutable: read_file no podrá leer PDF");
            })
            .ok();
        Self::with_program(program)
    }

    fn with_program(program: Option<PathBuf>) -> Self {
        Self {
            program,
            slots: Semaphore::new(MAX_CONCURRENT),
            running: AtomicUsize::new(0),
            peak: AtomicUsize::new(0),
        }
    }

    /// Turnos libres ahora mismo.
    pub fn available_slots(&self) -> usize {
        self.slots.available_permits()
    }

    /// Máximo de hijos vivos a la vez desde que se creó.
    pub fn peak(&self) -> usize {
        self.peak.load(Ordering::SeqCst)
    }
}

/// Cuenta un hijo vivo mientras exista (también si la petición se cancela).
struct Running<'a>(&'a Extractor);

impl<'a> Running<'a> {
    fn start(extractor: &'a Extractor) -> Self {
        let now = extractor.running.fetch_add(1, Ordering::SeqCst) + 1;
        extractor.peak.fetch_max(now, Ordering::SeqCst);
        Self(extractor)
    }
}

impl Drop for Running<'_> {
    fn drop(&mut self) {
        self.0.running.fetch_sub(1, Ordering::SeqCst);
    }
}

fn unsupported(message: &'static str) -> AppError {
    AppError::new(ErrorCode::UnsupportedFileType, message)
}

fn failed() -> AppError {
    unsupported("No se pudo extraer el texto del PDF.")
}

/// Extrae el texto de un PDF (como mucho [`MAX_INPUT_BYTES`]) en un subproceso.
/// Devuelve el texto y si se cortó en [`MAX_OUTPUT_BYTES`]. Un texto vacío es
/// `UNSUPPORTED_FILE_TYPE` (sin OCR).
pub async fn extract(state: &AppState, pdf: Vec<u8>) -> AppResult<(String, bool)> {
    if pdf.len() as u64 > MAX_INPUT_BYTES {
        return Err(AppError::internal("PDF de más de 1 MB en la extracción"));
    }
    let extractor = &*state.pdf;
    let Some(program) = extractor.program.clone() else {
        return Err(AppError::internal(
            "ejecutable de extracción PDF desconocido",
        ));
    };
    // El turno vive hasta el final de esta función o hasta que se cancele la
    // petición; en ambos casos el hijo ya está muerto (`kill_on_drop`).
    let _permit = extractor
        .slots
        .acquire()
        .await
        .map_err(AppError::internal)?;

    let mut command = tokio::process::Command::new(program);
    command
        .arg(SUBCOMMAND)
        .env_clear()
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    // Windows (solo desarrollo) necesita `SystemRoot` para cargar sus DLL.
    #[cfg(windows)]
    if let Some(root) = std::env::var_os("SystemRoot") {
        command.env("SystemRoot", root);
    }
    let mut child = command.spawn().map_err(AppError::internal)?;
    let _running = Running::start(extractor);

    let (Some(mut stdin), Some(stdout), Some(stderr)) =
        (child.stdin.take(), child.stdout.take(), child.stderr.take())
    else {
        return Err(AppError::internal("subproceso PDF sin tuberías"));
    };
    // Escritura y lecturas a la vez: ninguna tubería llena bloquea al hijo.
    let write = async move {
        // El hijo puede terminar sin leerlo todo (tubería rota): da igual, cuenta
        // su código de salida.
        let _ = stdin.write_all(&pdf).await;
        drop(stdin);
    };
    let io = async {
        let ((), out, err) = tokio::join!(
            write,
            read_bounded(stdout, MAX_OUTPUT_BYTES as u64 + 1),
            read_bounded(stderr, STDERR_BYTES),
        );
        let status = child.wait().await;
        (status, out, err)
    };
    let (status, out, err) = match tokio::time::timeout(TIMEOUT, io).await {
        Ok(finished) => finished,
        Err(_) => {
            if let Err(error) = child.start_kill() {
                tracing::warn!(%error, "no se pudo matar el subproceso PDF");
            }
            let _ = child.wait().await;
            tracing::warn!("la extracción PDF agotó el tiempo; se rechaza");
            return Err(failed());
        }
    };
    let status = status.map_err(AppError::internal)?;
    if let Ok(err) = &err {
        if !err.is_empty() {
            tracing::debug!(stderr = %String::from_utf8_lossy(err), "stderr del subproceso PDF");
        }
    }
    let out = out.map_err(AppError::internal)?;
    outcome(status, out)
}

/// Lee como mucho `limit` bytes y descarta el resto hasta el final, para que el
/// hijo nunca se bloquee escribiendo.
async fn read_bounded(mut source: impl AsyncRead + Unpin, limit: u64) -> std::io::Result<Vec<u8>> {
    let mut kept = Vec::new();
    (&mut source).take(limit).read_to_end(&mut kept).await?;
    tokio::io::copy(&mut source, &mut tokio::io::sink()).await?;
    Ok(kept)
}

/// Resultado según el código de salida del hijo.
fn outcome(status: ExitStatus, out: Vec<u8>) -> AppResult<(String, bool)> {
    let code = status.code().and_then(|c| u8::try_from(c).ok());
    match code {
        Some(exit::OK) => decode_output(out).ok_or_else(|| {
            tracing::warn!("el subproceso PDF devolvió texto que no es UTF-8");
            failed()
        }),
        Some(exit::ENCRYPTED) => Err(unsupported(
            "El PDF está cifrado: no se puede extraer su texto.",
        )),
        Some(exit::NO_TEXT) => Err(unsupported(
            "El PDF no tiene texto extraíble (por ejemplo, es un escaneo); no se hace OCR.",
        )),
        Some(exit::DAMAGED) => Err(unsupported(
            "El PDF está dañado o no es compatible con la extracción de texto.",
        )),
        _ => {
            tracing::warn!(%status, "el subproceso PDF terminó de forma anómala; se rechaza");
            Err(failed())
        }
    }
}

/// Texto de la salida: si supera [`MAX_OUTPUT_BYTES`], se corta ahí sin partir un
/// carácter y se marca como truncado. `None` si no es UTF-8.
fn decode_output(mut bytes: Vec<u8>) -> Option<(String, bool)> {
    let truncated = bytes.len() > MAX_OUTPUT_BYTES;
    if truncated {
        bytes.truncate(MAX_OUTPUT_BYTES);
    }
    match String::from_utf8(bytes) {
        Ok(text) => Some((text, truncated)),
        // Solo vale un carácter partido al final por el corte.
        Err(error) if truncated && error.utf8_error().error_len().is_none() => {
            let valid = error.utf8_error().valid_up_to();
            let mut bytes = error.into_bytes();
            bytes.truncate(valid);
            String::from_utf8(bytes).ok().map(|text| (text, true))
        }
        Err(_) => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_the_signature_not_the_extension() {
        assert!(is_pdf(b"%PDF-1.7\n..."));
        assert!(!is_pdf(b"hola %PDF-1.7"));
        assert!(!is_pdf(b"%PD"));
    }

    #[test]
    fn output_is_cut_at_a_character_boundary() {
        assert_eq!(
            decode_output(b"hola".to_vec()),
            Some(("hola".into(), false))
        );
        let exact = vec![b'a'; MAX_OUTPUT_BYTES];
        let (text, truncated) = decode_output(exact).expect("UTF-8");
        assert_eq!((text.len(), truncated), (MAX_OUTPUT_BYTES, false));

        // `ñ` (2 bytes) cruza el límite: se quita entera.
        let mut over = vec![b'a'; MAX_OUTPUT_BYTES - 1];
        over.extend_from_slice("ñ".as_bytes());
        let (text, truncated) = decode_output(over).expect("UTF-8");
        assert_eq!((text.len(), truncated), (MAX_OUTPUT_BYTES - 1, true));

        // UTF-8 inválido antes del corte → error.
        assert_eq!(decode_output(b"a\xffb".to_vec()), None);
    }

    #[cfg(unix)]
    #[test]
    fn exit_codes_map_to_messages() {
        use std::os::unix::process::ExitStatusExt;
        let status = |code: i32| ExitStatus::from_raw(code << 8);
        assert_eq!(
            outcome(status(0), b"texto".to_vec()),
            Ok(("texto".into(), false))
        );
        for (code, fragment) in [
            (exit::ENCRYPTED, "cifrado"),
            (exit::NO_TEXT, "no tiene texto"),
            (exit::DAMAGED, "dañado"),
            (1, "No se pudo extraer"),
            (101, "No se pudo extraer"),
        ] {
            let error = outcome(status(i32::from(code)), Vec::new()).expect_err("error");
            assert_eq!(error.code, ErrorCode::UnsupportedFileType);
            assert!(
                error.message.contains(fragment),
                "{code}: {}",
                error.message
            );
        }
        // Muerto por una señal (SIGKILL, SIGSEGV…).
        let error = outcome(ExitStatus::from_raw(9), Vec::new()).expect_err("señal");
        assert!(error.message.contains("No se pudo extraer"));
    }
}
