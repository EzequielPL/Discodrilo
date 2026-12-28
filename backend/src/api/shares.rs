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

/// `disk` es un disco entero.
#[derive(Clone, Copy, Serialize, JsonSchema)]
#[schemars(crate = "rmcp::schemars", rename_all = "lowercase")]
#[serde(rename_all = "lowercase")]
pub enum KindBody {
    Disk,
    Folder,
}

impl From<shares::ShareKind> for KindBody {
    fn from(kind: shares::ShareKind) -> Self {
        match kind {
            shares::ShareKind::Disk => Self::Disk,
            shares::ShareKind::Folder => Self::Folder,
        }
    }
}

/// Otro share visible que contiene a este.
#[derive(Serialize, JsonSchema)]
#[schemars(crate = "rmcp::schemars")]
pub struct InsideBody {
    share_id: String,
    /// Ruta de este share dentro de aquel.
    path: String,
}

#[derive(Serialize, JsonSchema)]
#[schemars(crate = "rmcp::schemars")]
pub struct ShareBody {
    id: String,
    name: String,
    kind: KindBody,
    /// `view` o `edit`.
    #[schemars(with = "AccessSchema")]
    access: Level,
    read_only: bool,
    free_bytes: Option<u64>,
    /// Solo en los discos.
    total_bytes: Option<u64>,
    /// Queda poco espacio en su disco.
    low_space: bool,
    /// Disco en el que está la carpeta, si se conoce.
    disk: Option<String>,
    /// Si los mismos archivos también están en otro share.
    inside: Option<InsideBody>,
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
                    kind: s.kind.into(),
                    access: s.access,
                    read_only: s.read_only,
                    free_bytes: s.free_bytes,
                    total_bytes: s.total_bytes,
                    low_space: s.low_space,
                    disk: s.disk,
                    inside: s.inside.map(|inside| InsideBody {
                        share_id: inside.share_id,
                        path: inside.path,
                    }),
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
