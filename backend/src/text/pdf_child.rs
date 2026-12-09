//! Hijo de extracción PDF (`discodrilo __extract-pdf`, ADR 0029). `main.rs` lo
//! despacha antes de leer la configuración, preparar privilegios, crear el runtime
//! o abrir `/data` y `/shares`: el hijo no abre archivos ni red.
//!
//! 1. Se limita a sí mismo ([`apply_limits`]). En Linux/Unix: `RLIMIT_AS`
//!    [`MEMORY_LIMIT`], `RLIMIT_CPU` [`CPU_SECONDS`], `RLIMIT_FSIZE` 0,
//!    `RLIMIT_NOFILE` [`MAX_OPEN_FILES`] y `RLIMIT_CORE` 0; en Linux, además,
//!    `PR_SET_PDEATHSIG` (`SIGKILL`) y `PR_SET_NO_NEW_PRIVS`. En Windows (solo
//!    desarrollo) no hay límites: solo protege el tiempo máximo del padre.
//! 2. Lee el PDF de stdin (como mucho 1 MB).
//! 3. Extrae con `pdf-extract` dentro de `catch_unwind`: un pánico normal es
//!    «dañado»; un desbordamiento de pila o la falta de memoria abortan el hijo, y
//!    el padre lo trata como fallo genérico.
//! 4. Escribe el texto en stdout (como mucho 1 MB + 1 bytes: el padre sabe así que
//!    sobra) y sale con un código de [`super::pdf::exit`].

use std::io::{Read, Write};
use std::process::ExitCode;

use super::pdf::exit;
use super::{MAX_INPUT_BYTES, MAX_OUTPUT_BYTES};

/// Espacio de direcciones máximo del hijo: 512 MiB.
pub const MEMORY_LIMIT: u64 = 512 * 1024 * 1024;
/// Tiempo de CPU máximo del hijo (el padre corta antes por tiempo real).
pub const CPU_SECONDS: u64 = 10;
/// Descriptores abiertos como máximo (stdin, stdout, stderr y poco más).
pub const MAX_OPEN_FILES: u64 = 16;

/// Por qué no hay texto.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Failure {
    Encrypted,
    NoText,
    Damaged,
}

impl Failure {
    fn exit_code(self) -> u8 {
        match self {
            Self::Encrypted => exit::ENCRYPTED,
            Self::NoText => exit::NO_TEXT,
            Self::Damaged => exit::DAMAGED,
        }
    }
}

/// Punto de entrada del subcomando.
pub fn run() -> ExitCode {
    // Sin límites no se extrae nada: código genérico.
    if apply_limits().is_err() {
        return ExitCode::FAILURE;
    }
    let mut pdf = Vec::new();
    let read = std::io::stdin()
        .lock()
        .take(MAX_INPUT_BYTES + 1)
        .read_to_end(&mut pdf);
    if read.is_err() || pdf.len() as u64 > MAX_INPUT_BYTES {
        return ExitCode::FAILURE;
    }
    match extract_text(&pdf) {
        Ok(text) => {
            let bytes = text.as_bytes();
            let end = bytes.len().min(MAX_OUTPUT_BYTES + 1);
            let mut stdout = std::io::stdout().lock();
            match stdout
                .write_all(&bytes[..end])
                .and_then(|()| stdout.flush())
            {
                Ok(()) => ExitCode::from(exit::OK),
                Err(_) => ExitCode::FAILURE,
            }
        }
        Err(failure) => ExitCode::from(failure.exit_code()),
    }
}

/// Texto de `pdf`, en el proceso actual (el hijo; las pruebas unitarias).
pub fn extract_text(pdf: &[u8]) -> Result<String, Failure> {
    let extracted = std::panic::catch_unwind(|| {
        let document = match pdf_extract::Document::load_mem(pdf) {
            Ok(document) => document,
            Err(_) if mentions_encrypt(pdf) => return Err(Failure::Encrypted),
            Err(_) => return Err(Failure::Damaged),
        };
        // Cifrado aunque `lopdf` lo haya descifrado con la contraseña vacía (solo
        // contraseña de propietario): se rechaza igual (ADR 0022).
        if document.was_encrypted() || document.is_encrypted() || document.trailer.has(b"Encrypt") {
            return Err(Failure::Encrypted);
        }
        let mut text = String::new();
        {
            let mut output = pdf_extract::PlainTextOutput::new(&mut text);
            pdf_extract::output_doc(&document, &mut output).map_err(|_| Failure::Damaged)?;
        }
        Ok(text)
    });
    let text = extracted.unwrap_or(Err(Failure::Damaged))?;
    if text.trim().is_empty() {
        return Err(Failure::NoText);
    }
    Ok(text)
}

/// ¿Aparece el nombre `/Encrypt` completo? Solo para elegir el mensaje cuando el PDF
/// no se puede cargar. Lineal en el tamaño.
fn mentions_encrypt(pdf: &[u8]) -> bool {
    const NAME: &[u8] = b"/Encrypt";
    pdf.windows(NAME.len() + 1)
        .any(|w| w.starts_with(NAME) && !w[NAME.len()].is_ascii_alphanumeric())
        || pdf.ends_with(NAME)
}

/// Baja un límite (blando y duro) sin intentar subir el duro actual. `rlim_t` es
/// `u64` en las plataformas de la imagen (Linux amd64/arm64) y en macOS.
#[cfg(unix)]
#[allow(clippy::useless_conversion)]
fn lower(resource: nix::sys::resource::Resource, soft: u64, hard: u64) -> nix::Result<()> {
    use nix::sys::resource::{getrlimit, rlim_t, setrlimit, RLIM_INFINITY};
    let (_, current) = getrlimit(resource)?;
    let cap = |value: u64| {
        let value = rlim_t::try_from(value).unwrap_or(RLIM_INFINITY);
        if current == RLIM_INFINITY {
            value
        } else {
            value.min(current)
        }
    };
    setrlimit(resource, cap(soft), cap(hard))
}

#[cfg(unix)]
fn apply_limits() -> nix::Result<()> {
    use nix::sys::resource::Resource;
    #[cfg(target_os = "linux")]
    {
        use nix::sys::prctl;
        // Si el servidor muere, el hijo también.
        prctl::set_pdeathsig(nix::sys::signal::Signal::SIGKILL)?;
        prctl::set_no_new_privs()?;
    }
    lower(Resource::RLIMIT_CORE, 0, 0)?;
    lower(Resource::RLIMIT_FSIZE, 0, 0)?;
    lower(Resource::RLIMIT_NOFILE, MAX_OPEN_FILES, MAX_OPEN_FILES)?;
    // Blando: SIGXCPU; un segundo después, SIGKILL.
    lower(Resource::RLIMIT_CPU, CPU_SECONDS, CPU_SECONDS + 1)?;
    #[cfg(not(any(target_os = "freebsd", target_os = "netbsd", target_os = "openbsd")))]
    lower(Resource::RLIMIT_AS, MEMORY_LIMIT, MEMORY_LIMIT)?;
    Ok(())
}

/// Windows (solo desarrollo): sin límites del sistema; queda el tiempo del padre.
#[cfg(not(unix))]
fn apply_limits() -> Result<(), std::convert::Infallible> {
    Ok(())
}

#[cfg(test)]
pub(crate) mod tests {
    use std::io::Write;

    use super::*;

    /// PDF mínimo de una página con `content` como contenido (comprimido o no) y
    /// tabla xref correcta. `trailer_extra` se añade al tráiler.
    pub(crate) fn build_pdf(content: &[u8], compressed: bool, trailer_extra: &str) -> Vec<u8> {
        let stream = if compressed {
            let mut encoder =
                flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
            encoder.write_all(content).expect("comprime");
            encoder.finish().expect("comprime")
        } else {
            content.to_vec()
        };
        let filter = if compressed {
            " /Filter /FlateDecode"
        } else {
            ""
        };
        let mut objects: Vec<Vec<u8>> = vec![
            b"<< /Type /Catalog /Pages 2 0 R >>".to_vec(),
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_vec(),
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>".to_vec(),
        ];
        let mut content_object =
            format!("<< /Length {}{filter} >>\nstream\n", stream.len()).into_bytes();
        content_object.extend_from_slice(&stream);
        content_object.extend_from_slice(b"\nendstream");
        objects.push(content_object);
        objects.push(
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"
                .to_vec(),
        );
        let mut pdf = b"%PDF-1.4\n".to_vec();
        let mut offsets = Vec::new();
        for (i, object) in objects.iter().enumerate() {
            offsets.push(pdf.len());
            pdf.extend_from_slice(format!("{} 0 obj\n", i + 1).as_bytes());
            pdf.extend_from_slice(object);
            pdf.extend_from_slice(b"\nendobj\n");
        }
        let xref = pdf.len();
        pdf.extend_from_slice(format!("xref\n0 {}\n", objects.len() + 1).as_bytes());
        pdf.extend_from_slice(b"0000000000 65535 f \n");
        for offset in offsets {
            pdf.extend_from_slice(format!("{offset:010} 00000 n \n").as_bytes());
        }
        pdf.extend_from_slice(
            format!(
                "trailer\n<< /Size {} /Root 1 0 R{trailer_extra} >>\nstartxref\n{xref}\n%%EOF\n",
                objects.len() + 1
            )
            .as_bytes(),
        );
        pdf
    }

    /// Operadores que escriben `text` (WinAnsi) en la página.
    pub(crate) fn text_operators(text: &[u8]) -> Vec<u8> {
        let mut ops = b"BT /F1 24 Tf 72 700 Td (".to_vec();
        ops.extend_from_slice(text);
        ops.extend_from_slice(b") Tj ET\n");
        ops
    }

    #[test]
    fn extracts_accented_text() {
        for compressed in [false, true] {
            let pdf = build_pdf(
                &text_operators(b"A\xf1o de pruebas Discodrilo"),
                compressed,
                "",
            );
            let text = extract_text(&pdf).expect("extrae");
            assert!(text.contains("Año de pruebas Discodrilo"), "{text:?}");
        }
    }

    #[test]
    fn classifies_encrypted_empty_and_damaged() {
        let ops = text_operators(b"secreto");
        let encrypted = build_pdf(&ops, false, " /Encrypt << /Filter /Standard /V 2 /R 3 >>");
        assert_eq!(extract_text(&encrypted), Err(Failure::Encrypted));
        let empty = build_pdf(b"q 1 0 0 1 0 0 cm Q\n", true, "");
        assert_eq!(extract_text(&empty), Err(Failure::NoText));
        let valid = build_pdf(&ops, true, "");
        assert_eq!(
            extract_text(&valid[..valid.len() / 2]),
            Err(Failure::Damaged)
        );
        assert_eq!(extract_text(b"%PDF-1.4\nbasura"), Err(Failure::Damaged));
    }

    #[test]
    fn finds_the_encrypt_name_only_whole() {
        assert!(mentions_encrypt(b"<< /Encrypt 5 0 R >>"));
        assert!(mentions_encrypt(b"<</Encrypt<<"));
        assert!(mentions_encrypt(b"x /Encrypt"));
        assert!(!mentions_encrypt(b"<< /EncryptMetadata false >>"));
    }
}
