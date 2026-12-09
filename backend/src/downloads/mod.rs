//! Descarga en streaming con `Range` (RF-6, ADR 0024 §5) y ZIP sin compresión al
//! vuelo con ZIP64 en dos pasos (ADR 0019, 0021): ver [`archive`].
//!
//! El archivo nunca se carga en memoria: se lee por bloques a medida que el
//! cliente consume la respuesta.

pub mod archive;

use std::io::{self, SeekFrom};

use axum::body::Bytes;
use futures_util::Stream;
use time::format_description::FormatItem;
use time::macros::format_description;
use time::{OffsetDateTime, PrimitiveDateTime};
use tokio::io::{AsyncReadExt, AsyncSeekExt};

use crate::auth::Principal;
use crate::error::AppResult;
use crate::filesystem::{Entry, SharePath};
use crate::permissions::Capability;
use crate::shares;
use crate::AppState;

pub use archive::{ArchiveDownload, ArchiveStore, ArchiveTicket};

/// Tamaño de los bloques enviados al cliente.
pub const CHUNK_SIZE: usize = 64 * 1024;

/// Archivo abierto y listo para enviar.
#[derive(Debug)]
pub struct FileDownload {
    pub entry: Entry,
    pub file: cap_std::fs::File,
    pub mime: String,
}

/// Abre un archivo para descargarlo. Carpeta → 400; symlink deshabilitado → 403.
pub async fn open(
    state: &AppState,
    principal: &Principal,
    share_id: &str,
    path: &str,
) -> AppResult<FileDownload> {
    let access = shares::access(state, principal, share_id, Capability::Read).await?;
    let path = SharePath::parse(path)?;
    let (file, entry) = access.run(move |root| root.open_file(&path)).await?;
    let mime = mime_for(&entry.name);
    Ok(FileDownload { entry, file, mime })
}

/// Tipo MIME por extensión; `application/octet-stream` si no se conoce.
pub fn mime_for(name: &str) -> String {
    mime_guess::from_path(name)
        .first_or_octet_stream()
        .essence_str()
        .to_owned()
}

/// Cómo responder a una petición con (o sin) `Range`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RangePlan {
    /// 200 con el archivo completo.
    Full,
    /// 206 con los bytes `start..=end`.
    Partial { start: u64, end: u64 },
    /// 416: el rango empieza después del final.
    Unsatisfiable,
}

/// Decide la respuesta según `Range` e `If-Range`. Solo se admite un rango; varios
/// rangos o uno que no se entiende se ignoran (200 completo, ADR 0024 §5).
/// `If-Range` debe coincidir exactamente con el `ETag` o con `Last-Modified`.
pub fn plan_range(range: Option<&str>, if_range: Option<&str>, entry: &Entry) -> RangePlan {
    let Some(range) = range else {
        return RangePlan::Full;
    };
    if let Some(validator) = if_range {
        let validator = validator.trim();
        let matches_etag = entry.etag().is_some_and(|tag| tag == validator);
        let matches_date = entry
            .modified
            .and_then(|m| parse_http_date(validator).map(|d| d == truncate_seconds(m)))
            .unwrap_or(false);
        if !matches_etag && !matches_date {
            return RangePlan::Full;
        }
    }
    let size = entry.size.unwrap_or(0);
    let Some(spec) = range.trim().strip_prefix("bytes=") else {
        return RangePlan::Full;
    };
    if spec.contains(',') {
        return RangePlan::Full;
    }
    let Some((first, last)) = spec.trim().split_once('-') else {
        return RangePlan::Full;
    };
    let (first, last) = (first.trim(), last.trim());
    let parse = |s: &str| -> Option<u64> {
        if s.is_empty() || !s.bytes().all(|b| b.is_ascii_digit()) {
            None
        } else {
            s.parse().ok()
        }
    };
    if first.is_empty() {
        // Sufijo: los últimos `n` bytes.
        let Some(n) = parse(last) else {
            return RangePlan::Full;
        };
        if n == 0 || size == 0 {
            return RangePlan::Unsatisfiable;
        }
        return RangePlan::Partial {
            start: size.saturating_sub(n),
            end: size - 1,
        };
    }
    let Some(start) = parse(first) else {
        return RangePlan::Full;
    };
    let end = if last.is_empty() {
        None
    } else {
        match parse(last) {
            Some(end) if end >= start => Some(end),
            _ => return RangePlan::Full,
        }
    };
    if start >= size {
        return RangePlan::Unsatisfiable;
    }
    RangePlan::Partial {
        start,
        end: end.map_or(size - 1, |e| e.min(size - 1)),
    }
}

/// Cuerpo con `len` bytes del archivo a partir de `start`. Si el archivo se acorta
/// mientras se envía, el flujo termina con error (la conexión se corta y el
/// cliente no recibe un archivo incompleto como si fuera bueno).
pub fn file_stream(
    file: cap_std::fs::File,
    start: u64,
    len: u64,
) -> impl Stream<Item = io::Result<Bytes>> + Send + 'static {
    let file = tokio::fs::File::from_std(file.into_std());
    futures_util::stream::try_unfold(
        (file, len, Some(start)),
        |(mut file, remaining, seek)| async move {
            if let Some(start) = seek.filter(|s| *s > 0) {
                file.seek(SeekFrom::Start(start)).await?;
            }
            if remaining == 0 {
                return Ok(None);
            }
            let want = usize::try_from(remaining).map_or(CHUNK_SIZE, |r| r.min(CHUNK_SIZE));
            let mut buf = vec![0u8; want];
            let read = file.read(&mut buf).await?;
            if read == 0 {
                return Err(io::Error::new(
                    io::ErrorKind::UnexpectedEof,
                    "el archivo se acortó durante la descarga",
                ));
            }
            buf.truncate(read);
            Ok(Some((
                Bytes::from(buf),
                (file, remaining - read as u64, None),
            )))
        },
    )
}

const HTTP_DATE: &[FormatItem<'static>] = format_description!(
    "[weekday repr:short], [day] [month repr:short] [year] [hour]:[minute]:[second] GMT"
);

/// Fecha HTTP (IMF-fixdate), p. ej. `Sun, 06 Dec 2026 12:00:00 GMT`.
pub fn http_date(at: OffsetDateTime) -> Option<String> {
    at.to_offset(time::UtcOffset::UTC).format(HTTP_DATE).ok()
}

fn parse_http_date(value: &str) -> Option<OffsetDateTime> {
    PrimitiveDateTime::parse(value, HTTP_DATE)
        .ok()
        .map(PrimitiveDateTime::assume_utc)
}

fn truncate_seconds(at: OffsetDateTime) -> OffsetDateTime {
    at.to_offset(time::UtcOffset::UTC)
        .replace_nanosecond(0)
        .unwrap_or(at)
}

/// `Content-Disposition: attachment` con nombre ASCII de reserva y `filename*`
/// UTF-8 (RFC 6266/8187).
pub fn content_disposition(name: &str) -> String {
    disposition("attachment", name)
}

/// `Content-Disposition: inline` para el visor, con los mismos nombres que la
/// descarga (ADR 0027 §3).
pub fn inline_disposition(name: &str) -> String {
    disposition("inline", name)
}

fn disposition(kind: &str, name: &str) -> String {
    let fallback: String = name
        .chars()
        .map(|c| {
            if c.is_ascii() && !c.is_ascii_control() && c != '"' && c != '\\' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let mut encoded = String::with_capacity(name.len() * 3);
    for byte in name.bytes() {
        if byte.is_ascii_alphanumeric() || b"!#$&+-.^_`|~".contains(&byte) {
            encoded.push(char::from(byte));
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
    }
    format!("{kind}; filename=\"{fallback}\"; filename*=UTF-8''{encoded}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::filesystem::EntryKind;
    use time::macros::datetime;

    fn file(size: u64) -> Entry {
        Entry {
            name: "a.bin".into(),
            path: SharePath::parse("a.bin").expect("ruta"),
            kind: EntryKind::File,
            size: Some(size),
            modified: Some(datetime!(2026-12-06 12:00:00.5 UTC)),
            symlink: false,
            disabled: false,
        }
    }

    fn plan(range: &str) -> RangePlan {
        plan_range(Some(range), None, &file(100))
    }

    #[test]
    fn single_ranges() {
        assert_eq!(plan("bytes=0-9"), RangePlan::Partial { start: 0, end: 9 });
        assert_eq!(plan("bytes=90-"), RangePlan::Partial { start: 90, end: 99 });
        assert_eq!(plan("bytes=-10"), RangePlan::Partial { start: 90, end: 99 });
        assert_eq!(plan("bytes=-500"), RangePlan::Partial { start: 0, end: 99 });
        assert_eq!(
            plan("bytes=50-500"),
            RangePlan::Partial { start: 50, end: 99 }
        );
        assert_eq!(
            plan("bytes=99-99"),
            RangePlan::Partial { start: 99, end: 99 }
        );
    }

    #[test]
    fn unsatisfiable_ranges() {
        assert_eq!(plan("bytes=100-"), RangePlan::Unsatisfiable);
        assert_eq!(plan("bytes=200-300"), RangePlan::Unsatisfiable);
        assert_eq!(plan("bytes=-0"), RangePlan::Unsatisfiable);
        assert_eq!(
            plan_range(Some("bytes=0-"), None, &file(0)),
            RangePlan::Unsatisfiable
        );
    }

    #[test]
    fn ignored_ranges() {
        for raw in [
            "bytes=0-1,5-6",
            "bytes=5-1",
            "bytes=a-b",
            "items=0-1",
            "bytes=-",
            "bytes=+1-2",
            "bytes",
        ] {
            assert_eq!(plan(raw), RangePlan::Full, "{raw}");
        }
        assert_eq!(plan_range(None, None, &file(100)), RangePlan::Full);
    }

    #[test]
    fn if_range_needs_exact_validator() {
        let entry = file(100);
        let etag = entry.etag().expect("etag");
        assert!(!etag.starts_with("W/"), "ETag fuerte");
        let date = http_date(entry.modified.expect("fecha")).expect("fecha http");
        assert_eq!(date, "Sun, 06 Dec 2026 12:00:00 GMT");
        let partial = RangePlan::Partial { start: 0, end: 9 };
        assert_eq!(plan_range(Some("bytes=0-9"), Some(&etag), &entry), partial);
        assert_eq!(plan_range(Some("bytes=0-9"), Some(&date), &entry), partial);
        for other in [
            "\"otro\"",
            &format!("W/{etag}"),
            "Mon, 07 Dec 2026 12:00:00 GMT",
            "x",
        ] {
            assert_eq!(
                plan_range(Some("bytes=0-9"), Some(other), &entry),
                RangePlan::Full,
                "{other}"
            );
        }
    }

    #[test]
    fn disposition_encodes_non_ascii() {
        assert_eq!(
            content_disposition("canción \"1\".mp3"),
            "attachment; filename=\"canci_n _1_.mp3\"; \
             filename*=UTF-8''canci%C3%B3n%20%221%22.mp3"
        );
        assert_eq!(
            content_disposition("a.txt"),
            "attachment; filename=\"a.txt\"; filename*=UTF-8''a.txt"
        );
        assert_eq!(
            inline_disposition("año.pdf"),
            "inline; filename=\"a_o.pdf\"; filename*=UTF-8''a%C3%B1o.pdf"
        );
    }

    #[test]
    fn mime_by_extension() {
        assert_eq!(mime_for("a.mp4"), "video/mp4");
        assert_eq!(mime_for("sin-extension"), "application/octet-stream");
    }
}
