//! Versión instalada, aviso de versiones nuevas y actualización (RF-12, ADR 0031).
//! La autorización la decide el servicio `updates`.

use axum::extract::State;
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};

use super::extract::{ApiJson, Authenticated};
use crate::error::AppResult;
use crate::updates::{self, InstallResult, InstallerState, UpdateStatus};
use crate::AppState;

#[derive(Serialize)]
pub struct LatestBody {
    version: String,
    published_at: String,
    url: String,
}

#[derive(Serialize)]
pub struct InstallerBody {
    state: &'static str,
    last_result: Option<&'static str>,
}

#[derive(Serialize)]
pub struct UpdateBody {
    current_version: &'static str,
    enabled: bool,
    checked_at: Option<String>,
    latest: Option<LatestBody>,
    update_available: bool,
    installer: InstallerBody,
}

impl From<UpdateStatus> for UpdateBody {
    fn from(status: UpdateStatus) -> Self {
        Self {
            current_version: updates::CURRENT_VERSION,
            enabled: status.enabled,
            checked_at: status.checked_at,
            latest: status.latest.map(|latest| LatestBody {
                version: latest.version,
                published_at: latest.published_at,
                url: latest.url,
            }),
            update_available: status.available,
            installer: InstallerBody {
                state: match status.installer.state {
                    InstallerState::None => "none",
                    InstallerState::Pinned => "pinned",
                    InstallerState::Ready => "ready",
                    InstallerState::Installing => "installing",
                },
                last_result: status.installer.last_result.map(|result| match result {
                    InstallResult::Failed => "failed",
                    InstallResult::Unchanged => "unchanged",
                }),
            },
        }
    }
}

pub async fn get_status(
    State(state): State<AppState>,
    auth: Authenticated,
) -> AppResult<Json<UpdateBody>> {
    let status = updates::status(&state, auth.principal()).await?;
    Ok(Json(status.into()))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UpdatePatch {
    enabled: bool,
}

pub async fn patch_settings(
    State(state): State<AppState>,
    auth: Authenticated,
    ApiJson(body): ApiJson<UpdatePatch>,
) -> AppResult<Json<UpdateBody>> {
    let status = updates::set_enabled(&state, auth.principal(), body.enabled).await?;
    Ok(Json(status.into()))
}

pub async fn check(
    State(state): State<AppState>,
    auth: Authenticated,
) -> AppResult<Json<UpdateBody>> {
    let status = updates::check_now(&state, auth.principal()).await?;
    Ok(Json(status.into()))
}

pub async fn install(
    State(state): State<AppState>,
    auth: Authenticated,
) -> AppResult<(StatusCode, Json<UpdateBody>)> {
    let status = updates::install(&state, auth.principal()).await?;
    Ok((StatusCode::ACCEPTED, Json(status.into())))
}
