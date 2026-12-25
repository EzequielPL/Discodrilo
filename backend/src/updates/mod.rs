//! Aviso de versiones nuevas (RF-12, ADR 0031 y 0032). Solo para el admin. Discodrilo no
//! descarga ni instala nada: solo pregunta a GitHub cuál es la última versión.

pub mod github;
mod version;

use time::{Duration, OffsetDateTime};

pub use version::Version;

use crate::auth::Principal;
use crate::db::{self, updates as updates_db};
use crate::error::{AppError, AppResult, ErrorCode};
use crate::permissions::can_manage_updates;
use crate::AppState;

/// Versión en ejecución.
pub const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");
const REPOSITORY: &str = "https://github.com/EzequielPL/Discodrilo";

/// Cada cuánto se consulta sola.
const CHECK_EVERY: Duration = Duration::hours(24);
/// «Buscar ahora» repetido dentro de este plazo devuelve lo que ya se sabe.
const MANUAL_CHECK_EVERY: Duration = Duration::seconds(60);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Latest {
    pub version: String,
    pub published_at: String,
    /// Página de la versión en GitHub.
    pub url: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UpdateStatus {
    pub enabled: bool,
    pub checked_at: Option<String>,
    pub latest: Option<Latest>,
    /// La última versión es posterior a la que se ejecuta.
    pub available: bool,
}

fn require_admin(principal: &Principal) -> AppResult<()> {
    if can_manage_updates(principal.role) {
        Ok(())
    } else {
        Err(AppError::forbidden())
    }
}

pub async fn status(state: &AppState, principal: &Principal) -> AppResult<UpdateStatus> {
    require_admin(principal)?;
    load(state).await
}

/// Activa o desactiva la consulta diaria y su aviso.
pub async fn set_enabled(
    state: &AppState,
    principal: &Principal,
    enabled: bool,
) -> AppResult<UpdateStatus> {
    require_admin(principal)?;
    updates_db::set_enabled(&state.db, enabled).await?;
    load(state).await
}

/// «Buscar ahora»: consulta aunque el aviso esté desactivado.
pub async fn check_now(state: &AppState, principal: &Principal) -> AppResult<UpdateStatus> {
    require_admin(principal)?;
    {
        let _turn = state.update_check.lock().await;
        let checked_at = updates_db::get(&state.db).await?.checked_at;
        if is_due(checked_at.as_deref(), state.clock.now(), MANUAL_CHECK_EVERY) {
            fetch_and_record(state).await?;
        }
    }
    load(state).await
}

/// Consulta diaria, desde el mantenimiento. Si falla se repite en la pasada siguiente.
pub async fn check_if_due(state: &AppState) -> AppResult<()> {
    let _turn = state.update_check.lock().await;
    let row = updates_db::get(&state.db).await?;
    if row.enabled && is_due(row.checked_at.as_deref(), state.clock.now(), CHECK_EVERY) {
        fetch_and_record(state).await?;
    }
    Ok(())
}

async fn load(state: &AppState) -> AppResult<UpdateStatus> {
    let row = updates_db::get(&state.db).await?;
    let available = row
        .latest
        .as_ref()
        .and_then(|(version, _)| Version::parse(version))
        .zip(Version::parse(CURRENT_VERSION))
        .is_some_and(|(latest, current)| latest > current);
    Ok(UpdateStatus {
        enabled: row.enabled,
        checked_at: row.checked_at,
        latest: row.latest.map(|(version, published_at)| Latest {
            url: format!("{REPOSITORY}/releases/tag/v{version}"),
            version,
            published_at,
        }),
        available,
    })
}

fn is_due(checked_at: Option<&str>, now: OffsetDateTime, every: Duration) -> bool {
    match checked_at.and_then(db::parse_timestamp) {
        // Una fecha futura es de un reloj que se ha corregido: no debe bloquear.
        Some(at) => at > now || now - at >= every,
        None => true,
    }
}

async fn fetch_and_record(state: &AppState) -> AppResult<()> {
    let url = state.config.releases_url.clone();
    let release = tokio::task::spawn_blocking(move || github::fetch_latest(&url))
        .await
        .map_err(AppError::internal)?
        .map_err(|error| {
            // Sin conexión a internet es una situación normal: no es un error interno.
            tracing::info!(%error, "no se pudo consultar la última versión");
            AppError::new(
                ErrorCode::UpdateCheckFailed,
                "No se pudo consultar GitHub. Comprueba que el servidor tiene conexión a internet.",
            )
        })?;
    let latest = release.map(|r| (r.version.to_string(), db::timestamp(r.published_at)));
    updates_db::record(
        &state.db,
        &db::timestamp(state.clock.now()),
        latest.as_ref().map(|(v, at)| (v.as_str(), at.as_str())),
    )
    .await?;
    Ok(())
}
