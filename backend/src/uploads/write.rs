//! Escritura directa de un archivo pequeño (`write_file` de MCP; RF-11, ADR 0009 y
//! 0028 §4). Reutiliza el staging y la publicación atómica de las subidas, sin
//! registro en `uploads`: todo ocurre en una sola llamada.
//!
//! - Contenido `utf8` o `base64` (estándar; se admiten saltos de línea y espacios
//!   intermedios, como en MIME); como mucho [`MAX_WRITE_BYTES`] decodificados.
//! - La carpeta padre debe existir (`NOT_FOUND`); no se crean padres, ni siquiera
//!   si desaparece entre la comprobación y la publicación.
//! - Nombres excluidos (`.DS_Store`, `Thumbs.db`, `desktop.ini`, `._*`) u ocultos en
//!   cualquier componente → `INVALID_INPUT`; el nombre final cumple las reglas de un
//!   nombre nuevo (ADR 0016, 0025).
//! - Se escribe en `.discodrilo/uploads`, `fsync` y `rename` atómico: sin
//!   `overwrite`, `RENAME_NOREPLACE` (existe → `CONFLICT`); con `overwrite`, solo
//!   se reemplaza un archivo regular (carpeta o symlink → `CONFLICT`).
//! - Si algo falla, el staging se borra; si el proceso se corta, la limpieza de 24 h
//!   lo trata como un resto sin registro (ADR 0026 §8).

use base64::Engine;

use super::{is_excluded_name, PathRejection};
use crate::auth::Principal;
use crate::db;
use crate::error::{AppError, AppResult, ErrorCode};
use crate::filesystem::staging::{PublishConflict, PublishPolicy, Published, Staging};
use crate::filesystem::{validate_new_name, EntryKind, FsError, PathError, SharePath};
use crate::permissions::Capability;
use crate::shares::access;
use crate::AppState;

/// Máximo de bytes decodificados: 10 MB (10 485 760 bytes, ADR 0009).
pub const MAX_WRITE_BYTES: usize = 10 * 1_048_576;
/// Prefijo de los staging de `write_file` (los de tus usan el id de la subida).
const STAGING_PREFIX: &str = "write-";

/// Codificación del contenido recibido.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Encoding {
    #[default]
    Utf8,
    Base64,
}

/// Archivo escrito.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Written {
    pub path: SharePath,
    pub bytes: u64,
}

fn too_large() -> AppError {
    AppError::new(
        ErrorCode::PayloadTooLarge,
        "El contenido supera 10 MB, el máximo de write_file.",
    )
}

/// Bytes del contenido según su codificación, con el límite de tamaño.
pub fn decode(content: String, encoding: Encoding) -> AppResult<Vec<u8>> {
    let bytes = match encoding {
        Encoding::Utf8 => content.into_bytes(),
        Encoding::Base64 => {
            // Cotas previas a decodificar: el base64 de 10 MB ocupa como mucho 4/3
            // más; con espacios y saltos de línea (MIME, cada 76 caracteres), se
            // admite el doble antes de quitarlos.
            let encoded_max = (MAX_WRITE_BYTES / 3 + 1) * 4;
            if content.len() > encoded_max * 2 {
                return Err(too_large());
            }
            let compact: Vec<u8> = content
                .bytes()
                .filter(|b| !b.is_ascii_whitespace())
                .collect();
            if compact.len() > encoded_max {
                return Err(too_large());
            }
            base64::engine::general_purpose::STANDARD
                .decode(&compact)
                .map_err(|_| AppError::invalid("El contenido no es base64 válido."))?
        }
    };
    if bytes.len() > MAX_WRITE_BYTES {
        return Err(too_large());
    }
    Ok(bytes)
}

/// Valida la ruta del archivo: sin excluidos, ocultos ni elementos del sistema de
/// Windows (`INVALID_INPUT`, no `NOT_FOUND` como en la lectura) y con un nombre final
/// nuevo válido.
pub fn target_path(raw: &str) -> AppResult<SharePath> {
    if raw.split('/').any(is_excluded_name) {
        return Err(PathRejection::Excluded.into());
    }
    let path = match SharePath::parse(raw) {
        Ok(path) => path,
        Err(PathError::Hidden) => {
            return Err(AppError::invalid(
                "No se puede escribir en elementos ocultos (los que empiezan por «.»).",
            ))
        }
        Err(PathError::System) => return Err(PathError::SystemName.into()),
        Err(error) => return Err(error.into()),
    };
    let name = path
        .name()
        .ok_or_else(|| AppError::invalid("Indica la ruta del archivo, no la raíz."))?;
    validate_new_name(name)?;
    Ok(path)
}

/// Escribe `content` en `path` (ADR 0028 §4).
pub async fn write_file(
    state: &AppState,
    principal: &Principal,
    share_id: &str,
    path: &str,
    content: String,
    encoding: Encoding,
    overwrite: bool,
) -> AppResult<Written> {
    let access = access(state, principal, share_id, Capability::Modify).await?;
    let target = target_path(path)?;
    let bytes = decode(content, encoding)?;
    let parent = target.parent().unwrap_or_default();
    access
        .run(move |root| match root.entry(&parent)?.kind {
            EntryKind::Dir => Ok(()),
            _ => Err(FsError::NotADirectory),
        })
        .await
        .map_err(parent_not_found)?;

    let len = bytes.len() as u64;
    let staging = format!("{STAGING_PREFIX}{}", db::new_id());
    let name = staging.clone();
    access.run(move |root| root.create_staging(&name)).await?;
    let result = stage_and_publish(&access, &staging, &target, bytes, overwrite).await;
    if !matches!(result, Ok(Published::Done(_))) {
        let name = staging.clone();
        if let Err(error) = access.run(move |root| root.remove_staging(&name)).await {
            tracing::warn!(?error, "no se pudo borrar el staging de write_file");
        }
    }
    match result.map_err(parent_not_found)? {
        Published::Done(path) => {
            tracing::info!(share = %access.share.name, user = %principal.username, "archivo escrito por MCP");
            Ok(Written { path, bytes: len })
        }
        Published::Conflict(PublishConflict::IsDirectory) => Err(AppError::conflict(
            "Ya existe una carpeta o un enlace con ese nombre; no se reemplaza.",
        )),
        Published::Conflict(PublishConflict::ParentOccupied) => Err(AppError::conflict(
            "La carpeta de destino no es una carpeta real.",
        )),
        Published::Conflict(_) => Err(AppError::conflict(
            "Ya existe un archivo con ese nombre; usa overwrite: true para reemplazarlo.",
        )),
    }
}

/// Un `NOT_FOUND` de la carpeta padre, con su mensaje.
fn parent_not_found(error: AppError) -> AppError {
    match error.code {
        ErrorCode::NotFound => {
            AppError::new(ErrorCode::NotFound, "La carpeta de destino no existe.")
        }
        _ => error,
    }
}

/// Escribe los bytes en el staging, hace `fsync` y publica con `rename` atómico.
async fn stage_and_publish(
    access: &crate::shares::ShareAccess,
    staging: &str,
    target: &SharePath,
    bytes: Vec<u8>,
    overwrite: bool,
) -> AppResult<Published> {
    let name = staging.to_owned();
    let opened = access.run(move |root| root.open_staging(&name, 0)).await?;
    let Staging::Ready(mut file) = opened else {
        return Err(AppError::internal("staging recién creado más corto que 0"));
    };
    file.write(&bytes).await?;
    file.commit().await?;
    drop(file);
    let name = staging.to_owned();
    let target = target.clone();
    let policy = if overwrite {
        PublishPolicy::Replace
    } else {
        PublishPolicy::Fail
    };
    access
        .run(move |root| root.publish_staging_into_existing(&name, &target, policy))
        .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_utf8_and_base64_within_the_limit() {
        assert_eq!(
            decode("hola".into(), Encoding::Utf8).ok(),
            Some(b"hola".to_vec())
        );
        assert_eq!(
            decode("aG9sYQ==".into(), Encoding::Base64).ok(),
            Some(b"hola".to_vec())
        );
        // Base64 MIME: saltos de línea y espacios intermedios.
        assert_eq!(
            decode("aG9s\r\nYQ==\n".into(), Encoding::Base64).ok(),
            Some(b"hola".to_vec())
        );
        assert_eq!(
            decode(" aG 9s YQ == ".into(), Encoding::Base64).ok(),
            Some(b"hola".to_vec())
        );
        let bad = decode("no es base64!".into(), Encoding::Base64).expect_err("inválido");
        assert_eq!(bad.code, ErrorCode::InvalidInput);
        let big = "a".repeat(MAX_WRITE_BYTES + 1);
        assert_eq!(
            decode(big, Encoding::Utf8).expect_err("grande").code,
            ErrorCode::PayloadTooLarge
        );
        assert!(decode("a".repeat(MAX_WRITE_BYTES), Encoding::Utf8).is_ok());
    }

    #[test]
    fn target_paths_reject_hidden_excluded_and_bad_names() {
        assert!(target_path("docs/nota.txt").is_ok());
        // Un padre existente con `\` es válido; un nombre nuevo con `\`, no.
        assert!(target_path(r"a\b/nota.txt").is_ok());
        for raw in [
            "",
            "docs/.oculto",
            ".discodrilo/uploads/x",
            "PAGEFILE.SYS",
            "docs/Thumbs.db",
            "._x/nota.txt",
            "../fuera.txt",
            "/abs.txt",
            r"docs/a\b.txt",
            "docs//x",
        ] {
            let error = target_path(raw).expect_err(raw);
            assert_eq!(error.code, ErrorCode::InvalidInput, "{raw}");
        }
    }
}
