//! Consulta de la última versión publicada: la única petición que Discodrilo hace
//! hacia fuera (ADR 0031). No lleva credenciales ni ningún dato de la instalación;
//! GitHub solo ve la IP y la versión, en `User-Agent`.

use std::sync::Arc;
use std::time::Duration;

use serde::Deserialize;
use thiserror::Error;
use time::format_description::well_known::Rfc3339;
use time::OffsetDateTime;
use ureq::tls::{TlsConfig, TlsProvider};

use super::Version;

/// Última *release* publicada; GitHub no cuenta los borradores ni las *prereleases*.
pub const RELEASES_URL: &str = "https://api.github.com/repos/EzequielPL/Discodrilo/releases/latest";

const TIMEOUT: Duration = Duration::from_secs(10);
/// La respuesta incluye las notas de la versión; nunca se acerca a este tamaño.
const MAX_BODY: u64 = 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Release {
    pub version: Version,
    pub published_at: OffsetDateTime,
}

#[derive(Debug, Error)]
pub enum FetchError {
    #[error("{0}")]
    Http(#[from] ureq::Error),
    #[error("respuesta con estado {0}")]
    Status(u16),
    #[error("respuesta no válida: {0}")]
    Body(#[from] serde_json::Error),
    #[error("fecha de publicación no válida")]
    Date,
}

#[derive(Deserialize)]
struct Body {
    tag_name: String,
    published_at: String,
}

/// Bloqueante. `None`: no hay ninguna versión publicada con número `x.y.z`.
pub fn fetch_latest(url: &str) -> Result<Option<Release>, FetchError> {
    // Obsoleta solo por no tener cifrado poscuántico: aquí no viaja ningún secreto, y la
    // alternativa (aws-lc) pesa más y complica la compilación cruzada (ADR 0031).
    #[allow(deprecated)]
    let crypto = rustls::crypto::ring::default_provider();
    let tls = TlsConfig::builder()
        .provider(TlsProvider::Rustls)
        .unversioned_rustls_crypto_provider(Arc::new(crypto))
        .build();
    let agent = ureq::Agent::config_builder()
        .tls_config(tls)
        // Solo las pruebas usan http; tampoco se sigue una redirección que baje a http.
        .https_only(url.starts_with("https://"))
        .http_status_as_error(false)
        .timeout_global(Some(TIMEOUT))
        .user_agent(concat!("discodrilo/", env!("CARGO_PKG_VERSION")))
        .build()
        .new_agent();
    let mut response = agent
        .get(url)
        .header("accept", "application/vnd.github+json")
        .call()?;
    match response.status().as_u16() {
        200 => {}
        404 => return Ok(None),
        status => return Err(FetchError::Status(status)),
    }
    let reader = response.body_mut().with_config().limit(MAX_BODY).reader();
    let body: Body = serde_json::from_reader(reader)?;
    let Some(version) = Version::parse(&body.tag_name) else {
        return Ok(None);
    };
    let published_at =
        OffsetDateTime::parse(&body.published_at, &Rfc3339).map_err(|_| FetchError::Date)?;
    Ok(Some(Release {
        version,
        published_at,
    }))
}
