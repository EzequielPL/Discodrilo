//! Shares visibles para el usuario (RF-3, pantalla Inicio).

use axum::extract::State;
use axum::Json;
use rmcp::schemars::JsonSchema;
use serde::Serialize;

use super::extract::Authenticated;
use crate::error::AppResult;
use crate::permissions::Level;
use crate::shares;
use crate::AppState;

/// Valores de `access` (solo para el `outputSchema` de MCP).
#[derive(JsonSchema)]
#[schemars(crate = "rmcp::schemars", rename_all = "lowercase")]
#[allow(dead_code)]
enum AccessSchema {
    View,
    Edit,
}

#[derive(Serialize, JsonSchema)]
#[schemars(crate = "rmcp::schemars")]
pub struct ShareBody {
    id: String,
    name: String,
    /// `view` o `edit`.
    #[schemars(with = "AccessSchema")]
    access: Level,
    read_only: bool,
    free_bytes: Option<u64>,
}

#[derive(Serialize, JsonSchema)]
#[schemars(crate = "rmcp::schemars")]
pub struct ShareList {
    shares: Vec<ShareBody>,
}

impl From<Vec<shares::VisibleShare>> for ShareList {
    fn from(shares: Vec<shares::VisibleShare>) -> Self {
        Self {
            shares: shares
                .into_iter()
                .map(|s| ShareBody {
                    id: s.id,
                    name: s.name,
                    access: s.access,
                    read_only: s.read_only,
                    free_bytes: s.free_bytes,
                })
                .collect(),
        }
    }
}

pub async fn list_shares(
    State(state): State<AppState>,
    auth: Authenticated,
) -> AppResult<Json<ShareList>> {
    let shares = shares::list_for(&state, auth.principal()).await?;
    Ok(Json(shares.into()))
}
