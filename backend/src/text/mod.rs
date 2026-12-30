//! Lectura de un archivo como texto para `read_file` de MCP (RF-11, ADR 0009, 0022,
//! 0028 §3 y 0029).
//!
//! - Entrada: como mucho [`MAX_INPUT_BYTES`]; más → `PAYLOAD_TOO_LARGE`.
//! - PDF (firma `%PDF-` al principio del contenido, no la extensión): texto
//!   extraído en un subproceso con límites ([`pdf`], [`pdf_child`]); la salida se
//!   trunca a [`MAX_OUTPUT_BYTES`] y se indica con `truncated` (ADR 0022 §4).
//! - Texto: UTF-8, UTF-16 con BOM o Windows-1252, siempre sin NUL (ADR 0028 §18). Si
//!   al pasarlo a UTF-8 supera [`MAX_OUTPUT_BYTES`], también se corta.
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
    /// El texto se cortó en [`MAX_OUTPUT_BYTES`].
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
        Some(text) => {
            let (text, truncated) = truncate(text);
            Ok(FileText {
                text,
                source: TextSource::Text,
                truncated,
            })
        }
        None => Err(AppError::new(
            ErrorCode::UnsupportedFileType,
            "Es un archivo binario: read_file solo lee texto y PDF.",
        )),
    }
}

/// Texto de un archivo, sin el BOM inicial; `None` si es binario. Mismo criterio que
/// el visor (`decodeText`, ADR 0027 §156): UTF-16 si lo dice el BOM, UTF-8 si es
/// válido y, si no, Windows-1252, la codificación de los textos antiguos de Windows.
pub fn decode_text(mut bytes: Vec<u8>) -> Option<String> {
    if let Some(rest) = bytes.strip_prefix(b"\xFF\xFE") {
        return decode_utf16(rest, u16::from_le_bytes);
    }
    if let Some(rest) = bytes.strip_prefix(b"\xFE\xFF") {
        return decode_utf16(rest, u16::from_be_bytes);
    }
    if bytes.starts_with(BOM) {
        bytes.drain(..BOM.len());
    }
    if bytes.contains(&0) {
        return None;
    }
    match String::from_utf8(bytes) {
        Ok(text) => Some(text),
        Err(error) => decode_windows_1252(error.as_bytes()),
    }
}

fn decode_utf16(bytes: &[u8], unit: fn([u8; 2]) -> u16) -> Option<String> {
    let (pairs, []) = bytes.as_chunks::<2>() else {
        return None;
    };
    char::decode_utf16(pairs.iter().map(|pair| unit(*pair)))
        .map(|c| c.ok().filter(|c| *c != '\0'))
        .collect()
}

/// Caracteres de 0x80 a 0x9F; `\0` en los cinco que Windows-1252 no define.
const WINDOWS_1252: [char; 32] = [
    '€', '\0', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\0', 'Ž', '\0', '\0', '‘',
    '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\0', 'ž', 'Ÿ',
];

/// Cualquier byte vale como Windows-1252, así que se rechaza lo que no aparece en un
/// texto: caracteres de control y bytes sin definir. También lo que es sobre todo UTF-8
/// con algún byte dañado: saldría con «Ã±» en vez de sus acentos.
fn decode_windows_1252(bytes: &[u8]) -> Option<String> {
    let lossy = String::from_utf8_lossy(bytes);
    let broken = lossy.matches(char::REPLACEMENT_CHARACTER).count();
    if lossy.chars().filter(|c| !c.is_ascii()).count() > 2 * broken {
        return None;
    }
    bytes
        .iter()
        .map(|&byte| match byte {
            b'\t' | b'\n' | b'\r' | b'\x0C' | b' '..=b'~' | 0xA0..=0xFF => Some(char::from(byte)),
            0x80..=0x9F => Some(WINDOWS_1252[usize::from(byte - 0x80)]).filter(|c| *c != '\0'),
            _ => None,
        })
        .collect()
}

/// Corta en [`MAX_OUTPUT_BYTES`] sin partir un carácter: en UTF-8, un texto de otra
/// codificación ocupa más que el archivo.
fn truncate(mut text: String) -> (String, bool) {
    if text.len() <= MAX_OUTPUT_BYTES {
        return (text, false);
    }
    let end = (0..=MAX_OUTPUT_BYTES)
        .rev()
        .find(|end| text.is_char_boundary(*end))
        .unwrap_or(0);
    text.truncate(end);
    (text, true)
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
    fn windows_texts_are_decoded() {
        assert_eq!(
            decode_text(b"Canci\xf3n, a\xf1o\r\n12 \x80 \x96 \x93ya\x94".to_vec()).as_deref(),
            Some("Canción, año\r\n12 € – “ya”")
        );
        let utf16 = |text: &str, bom: [u8; 2], bytes: fn(u16) -> [u8; 2]| {
            let units = text.encode_utf16().flat_map(bytes);
            bom.into_iter().chain(units).collect::<Vec<u8>>()
        };
        for encoded in [
            utf16("año € 🐊", [0xFF, 0xFE], u16::to_le_bytes),
            utf16("año € 🐊", [0xFE, 0xFF], u16::to_be_bytes),
        ] {
            assert_eq!(decode_text(encoded).as_deref(), Some("año € 🐊"));
        }
    }

    #[test]
    fn binary_is_rejected() {
        for binary in [
            &b"a\0b"[..],
            b"\x89PNG\r\n\x1a\n",
            // Controles o bytes sin definir en Windows-1252.
            b"a\xf1o\x01",
            b"a\xf1o\x81",
            // UTF-16 con medio carácter, con un sustituto suelto o con NUL.
            b"\xFF\xFEh\0o",
            b"\xFF\xFE\x00\xD8h\0",
            b"\xFF\xFEh\0\0\0",
        ] {
            assert_eq!(decode_text(binary.to_vec()), None, "{binary:?}");
        }
        // UTF-8 con un byte dañado, no Windows-1252.
        let mut damaged = "canción, año, ñandú".as_bytes().to_vec();
        damaged.push(0xF1);
        assert_eq!(decode_text(damaged), None);
    }

    #[test]
    fn output_is_cut_at_the_limit() {
        // 1 MiB en Windows-1252 son 2 MiB en UTF-8.
        let text = decode_text(vec![0xF1; MAX_OUTPUT_BYTES]).expect("texto");
        let (text, truncated) = truncate(text);
        assert_eq!((text.len(), truncated), (MAX_OUTPUT_BYTES, true));
        let (text, truncated) = truncate(format!("a{}", "ñ".repeat(MAX_OUTPUT_BYTES / 2)));
        assert_eq!((text.len(), truncated), (MAX_OUTPUT_BYTES - 1, true));
        assert_eq!(truncate("año".into()), ("año".into(), false));
    }
}
