//! Lectura de un archivo como texto para `read_file` de MCP (RF-11, ADR 0009, 0022,
//! 0028 §3 y 0029).
//!
//! - Entrada: como mucho [`MAX_INPUT_BYTES`]; más → `PAYLOAD_TOO_LARGE`.
//! - PDF (firma `%PDF-` al principio del contenido, no la extensión): texto
//!   extraído en un subproceso con límites ([`pdf`], [`pdf_child`]); la salida se
//!   trunca a [`MAX_OUTPUT_BYTES`] y se indica con `truncated` (ADR 0022 §4).
//! - Texto: UTF-8 válido sin bytes NUL, con o sin BOM (se quita). Sin detección de
//!   otras codificaciones.
//! - Lo demás → `UNSUPPORTED_FILE_TYPE` («archivo binario»).
//!
//! La autorización, las reglas de ruta y la apertura sin seguir symlinks son las de
//! la descarga ([`downloads::open`]).

pub mod pdf;
pub mod pdf_child;

use std::io::Read;

use serde::Serialize;

use crate::auth::Principal;
use crate::downloads;
use crate::error::{AppError, AppResult, ErrorCode};
use crate::AppState;

/// Tamaño máximo del archivo leído: 1 MB (1 048 576 bytes, ADR 0009).
pub const MAX_INPUT_BYTES: u64 = 1_048_576;
/// Tamaño máximo del texto devuelto: 1 MB (ADR 0009, 0022 §4).
pub const MAX_OUTPUT_BYTES: usize = 1_048_576;

const BOM: &[u8] = b"\xEF\xBB\xBF";

/// Origen del texto devuelto.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum TextSource {
    Text,
    Pdf,
}

/// Texto leído de un archivo.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileText {
    pub text: String,
    pub source: TextSource,
    /// El texto extraído se cortó en [`MAX_OUTPUT_BYTES`].
    pub truncated: bool,
}

fn too_large() -> AppError {
    AppError::new(
        ErrorCode::PayloadTooLarge,
        "El archivo supera 1 MB, el máximo que se puede leer como texto.",
    )
}

/// Lee `path` como texto o como texto extraído de un PDF.
pub async fn read(
    state: &AppState,
    principal: &Principal,
    share_id: &str,
    path: &str,
) -> AppResult<FileText> {
    let opened = downloads::open(state, principal, share_id, path).await?;
    if opened.entry.size.unwrap_or(0) > MAX_INPUT_BYTES {
        return Err(too_large());
    }
    let file = opened.file;
    // Se lee con tope por si el archivo crece entre `stat` y la lectura.
    let bytes = tokio::task::spawn_blocking(move || {
        let mut bytes = Vec::new();
        file.take(MAX_INPUT_BYTES + 1).read_to_end(&mut bytes)?;
        Ok::<_, std::io::Error>(bytes)
    })
    .await
    .map_err(AppError::internal)?
    .map_err(AppError::internal)?;
    if bytes.len() as u64 > MAX_INPUT_BYTES {
        return Err(too_large());
    }
    if pdf::is_pdf(&bytes) {
        let (text, truncated) = pdf::extract(state, bytes).await?;
        return Ok(FileText {
            text,
            source: TextSource::Pdf,
            truncated,
        });
    }
    match decode_text(bytes) {
        Some(text) => Ok(FileText {
            text,
            source: TextSource::Text,
            truncated: false,
        }),
        None => Err(AppError::new(
            ErrorCode::UnsupportedFileType,
            "Es un archivo binario: read_file solo lee texto UTF-8 y PDF.",
        )),
    }
}

/// Texto UTF-8 válido sin NUL, sin el BOM inicial. `None` si no lo es.
pub fn decode_text(mut bytes: Vec<u8>) -> Option<String> {
    if bytes.starts_with(BOM) {
        bytes.drain(..BOM.len());
    }
    if bytes.contains(&0) {
        return None;
    }
    String::from_utf8(bytes).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn utf8_without_nul_is_text() {
        assert_eq!(decode_text(b"hola".to_vec()).as_deref(), Some("hola"));
        assert_eq!(
            decode_text("año €".as_bytes().to_vec()).as_deref(),
            Some("año €")
        );
        assert_eq!(decode_text(Vec::new()).as_deref(), Some(""));
    }

    #[test]
    fn bom_is_removed() {
        assert_eq!(
            decode_text(b"\xEF\xBB\xBFhola".to_vec()).as_deref(),
            Some("hola")
        );
        // Solo el primero.
        assert_eq!(
            decode_text(b"\xEF\xBB\xBF\xEF\xBB\xBFx".to_vec()).as_deref(),
            Some("\u{feff}x")
        );
    }

    #[test]
    fn binary_is_rejected() {
        assert_eq!(decode_text(b"a\0b".to_vec()), None);
        // Latin-1 («año») no es UTF-8: no se adivinan codificaciones.
        assert_eq!(decode_text(b"a\xf1o".to_vec()), None);
        assert_eq!(decode_text(b"\x89PNG\r\n\x1a\n".to_vec()), None);
        // UTF-16 con BOM lleva NUL.
        assert_eq!(decode_text(b"\xFF\xFEh\0o\0".to_vec()), None);
    }
}
