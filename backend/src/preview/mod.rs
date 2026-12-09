//! Previsualización de PDF, texto (≤ 1 MiB) e imágenes con cabeceras seguras;
//! SVG sin scripts (RF-9, ADR 0027 §1–4). La lectura como texto para MCP (también
//! de PDF) está en `text`.
//!
//! El tipo se decide solo por la extensión del nombre, sin distinguir mayúsculas,
//! contra una lista cerrada; nunca se examina el contenido. Todo el texto se sirve
//! como `text/plain; charset=utf-8` (HTML y XML incluidos: nunca se interpretan).
//! La autorización, las reglas de ruta y la apertura del archivo son las de la
//! descarga ([`downloads::open`]).

use crate::auth::Principal;
use crate::downloads::{self, FileDownload};
use crate::error::{AppError, AppResult, ErrorCode};
use crate::AppState;

/// Tamaño máximo de un texto previsualizable: 1 MiB (ADR 0027 §1).
pub const MAX_TEXT_BYTES: u64 = 1_048_576;

/// `Content-Type` de todos los textos.
pub const TEXT_CONTENT_TYPE: &str = "text/plain; charset=utf-8";

/// CSP de toda respuesta del visor (ADR 0027 §3): sin scripts ni recursos
/// externos y en `sandbox` por si el archivo se abre directamente.
pub const CONTENT_SECURITY_POLICY: &str =
    "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox";

/// Familia de tipo que el visor sabe mostrar.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PreviewKind {
    Image,
    Pdf,
    Text,
}

/// Extensiones de texto (ADR 0027 §2).
const TEXT_EXTENSIONS: &[&str] = &[
    "txt",
    "md",
    "log",
    "csv",
    "tsv",
    "json",
    "xml",
    "yaml",
    "yml",
    "toml",
    "ini",
    "conf",
    "cfg",
    "env",
    "srt",
    "vtt",
    "nfo",
    "sh",
    "bash",
    "ps1",
    "bat",
    "py",
    "js",
    "mjs",
    "cjs",
    "ts",
    "tsx",
    "jsx",
    "css",
    "scss",
    "html",
    "htm",
    "rs",
    "go",
    "java",
    "kt",
    "c",
    "h",
    "cpp",
    "hpp",
    "cs",
    "rb",
    "php",
    "sql",
    "lua",
    "swift",
    "dockerfile",
    "gitignore",
];

/// Tipo y `Content-Type` según la extensión del nombre; `None` si no se admite
/// (también sin extensión o con el nombre terminado en punto).
pub fn classify(name: &str) -> Option<(PreviewKind, &'static str)> {
    let (stem, extension) = name.rsplit_once('.')?;
    if stem.is_empty() || extension.is_empty() {
        return None;
    }
    let extension = extension.to_ascii_lowercase();
    let image = match extension.as_str() {
        "jpg" | "jpeg" => Some("image/jpeg"),
        "png" => Some("image/png"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        "avif" => Some("image/avif"),
        "bmp" => Some("image/bmp"),
        "ico" => Some("image/x-icon"),
        "svg" => Some("image/svg+xml"),
        _ => None,
    };
    if let Some(content_type) = image {
        return Some((PreviewKind::Image, content_type));
    }
    if extension == "pdf" {
        return Some((PreviewKind::Pdf, "application/pdf"));
    }
    TEXT_EXTENSIONS
        .contains(&extension.as_str())
        .then_some((PreviewKind::Text, TEXT_CONTENT_TYPE))
}

/// Archivo abierto para el visor.
#[derive(Debug)]
pub struct FilePreview {
    pub download: FileDownload,
    pub kind: PreviewKind,
    pub content_type: &'static str,
}

/// Abre un archivo para el visor. Primero se aplican las reglas de la descarga
/// (permiso, ruta, ocultos, symlinks, carpeta → 400), así que un tipo no admitido
/// nunca revela nada que la descarga no revelaría. Después: tipo no admitido →
/// 415; texto de más de 1 MiB → 413 (imágenes y PDF no tienen límite).
pub async fn open(
    state: &AppState,
    principal: &Principal,
    share_id: &str,
    path: &str,
) -> AppResult<FilePreview> {
    let download = downloads::open(state, principal, share_id, path).await?;
    let Some((kind, content_type)) = classify(&download.entry.name) else {
        return Err(AppError::new(
            ErrorCode::UnsupportedFileType,
            "No se puede previsualizar este tipo de archivo; descárgalo.",
        ));
    };
    if kind == PreviewKind::Text && download.entry.size.unwrap_or(0) > MAX_TEXT_BYTES {
        return Err(AppError::new(
            ErrorCode::PayloadTooLarge,
            "El texto supera 1 MiB; descárgalo para verlo.",
        ));
    }
    Ok(FilePreview {
        download,
        kind,
        content_type,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn images_pdf_and_text() {
        for (name, content_type) in [
            ("a.jpg", "image/jpeg"),
            ("a.jpeg", "image/jpeg"),
            ("a.png", "image/png"),
            ("a.gif", "image/gif"),
            ("a.webp", "image/webp"),
            ("a.avif", "image/avif"),
            ("a.bmp", "image/bmp"),
            ("a.ico", "image/x-icon"),
            ("a.svg", "image/svg+xml"),
        ] {
            assert_eq!(
                classify(name),
                Some((PreviewKind::Image, content_type)),
                "{name}"
            );
        }
        assert_eq!(
            classify("informe.pdf"),
            Some((PreviewKind::Pdf, "application/pdf"))
        );
        for extension in TEXT_EXTENSIONS {
            assert_eq!(
                classify(&format!("a.{extension}")),
                Some((PreviewKind::Text, TEXT_CONTENT_TYPE)),
                "{extension}"
            );
        }
    }

    #[test]
    fn html_and_xml_are_plain_text() {
        for name in ["index.html", "a.htm", "datos.xml", "dibujo.svg.html"] {
            assert_eq!(classify(name), Some((PreviewKind::Text, TEXT_CONTENT_TYPE)));
        }
    }

    #[test]
    fn extension_ignores_case_and_uses_the_last_one() {
        assert_eq!(classify("FOTO.JPG").map(|c| c.1), Some("image/jpeg"));
        assert_eq!(classify("Dibujo.SvG").map(|c| c.1), Some("image/svg+xml"));
        assert_eq!(classify("A.PDF").map(|c| c.0), Some(PreviewKind::Pdf));
        assert_eq!(classify("Main.RS").map(|c| c.0), Some(PreviewKind::Text));
        assert_eq!(
            classify("copia.tar.txt").map(|c| c.0),
            Some(PreviewKind::Text)
        );
        assert_eq!(classify("foto.png.exe"), None);
    }

    #[test]
    fn unsupported_names() {
        for name in [
            "sin-extension",
            "Dockerfile",
            "punto.",
            ".txt",
            "",
            "a.exe",
            "a.mp4",
            "a.mp3",
            "a.docx",
            "a.zip",
            "a.tiff",
            "a.txt ",
            "a.jpgx",
        ] {
            assert_eq!(classify(name), None, "{name:?}");
        }
    }
}
