//! Shares visibles para el usuario (RF-3, pantalla Inicio).

use axum::extract::State;
use axum::Json;
use serde::Serialize;

use super::extract::Authenticated;
use crate::error::AppResult;
use crate::permissions::Level;
use crate::shares;
use crate::AppState;

#[derive(Serialize)]
pub struct ShareBody {
    id: String,
    name: String,
    access: Level,
    read_only: bool,
    free_bytes: Option<u64>,
}

#[derive(Serialize)]
pub struct ShareList {
    shares: Vec<ShareBody>,
}

pub async fn list_shares(
    State(state): State<AppState>,
    auth: Authenticated,
) -> AppResult<Json<ShareList>> {
    let shares = shares::list_for(&state, auth.principal()).await?;
    Ok(Json(ShareList {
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
    }))
}
