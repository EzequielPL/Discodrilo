//! Historial de subidas del usuario (RF-5, ADR 0026, punto 29): lista paginada y borrado.
//! Cada usuario, también el admin, ve y borra solo el suyo.

use base64::Engine;

use crate::auth::Principal;
use crate::db;
use crate::db::upload_history::{self as history_db, HistoryRow, Position};
use crate::error::{AppError, AppResult};
use crate::AppState;

pub const DEFAULT_LIMIT: u32 = 50;
pub const MAX_LIMIT: u32 = 200;

/// Cómo terminó una subida.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UploadResult {
    Completed,
    /// La canceló su creador.
    Cancelled,
    /// Se borró sin terminar: 24 h sin actividad o staging perdido.
    Abandoned,
}

impl UploadResult {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Completed => "completed",
            Self::Cancelled => "cancelled",
            Self::Abandoned => "abandoned",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "completed" => Some(Self::Completed),
            "cancelled" => Some(Self::Cancelled),
            "abandoned" => Some(Self::Abandoned),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HistoryPage {
    pub entries: Vec<HistoryRow>,
    pub next_cursor: Option<String>,
}

/// Valida `limit` y `cursor` recibidos como texto.
pub fn parse_page(limit: Option<&str>, cursor: Option<&str>) -> AppResult<(u32, Option<Position>)> {
    let limit = match limit {
        None => DEFAULT_LIMIT,
        Some(raw) => raw
            .parse::<u32>()
            .ok()
            .filter(|n| (1..=MAX_LIMIT).contains(n))
            .ok_or_else(|| AppError::invalid("El límite debe estar entre 1 y 200."))?,
    };
    let cursor = match cursor.filter(|c| !c.is_empty()) {
        None => None,
        Some(raw) => {
            Some(decode_cursor(raw).ok_or_else(|| AppError::invalid("Cursor no válido."))?)
        }
    };
    Ok((limit, cursor))
}

fn encode_cursor(row: &HistoryRow) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD
        .encode(format!("{}|{}", row.finished_at, row.id))
}

fn decode_cursor(raw: &str) -> Option<Position> {
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(raw)
        .ok()?;
    let text = String::from_utf8(bytes).ok()?;
    let (finished_at, id) = text.split_once('|')?;
    db::parse_timestamp(finished_at)?;
    if id.is_empty() {
        return None;
    }
    Some(Position {
        finished_at: finished_at.to_owned(),
        id: id.to_owned(),
    })
}

pub async fn list(
    state: &AppState,
    principal: &Principal,
    limit: u32,
    cursor: Option<Position>,
) -> AppResult<HistoryPage> {
    let mut entries =
        history_db::list(&state.db, &principal.user_id, cursor.as_ref(), limit + 1).await?;
    let next_cursor = if entries.len() > limit as usize {
        entries.truncate(limit as usize);
        entries.last().map(encode_cursor)
    } else {
        None
    };
    Ok(HistoryPage {
        entries,
        next_cursor,
    })
}

/// Vacía el historial. No toca los archivos ni las subidas en curso.
pub async fn clear(state: &AppState, principal: &Principal) -> AppResult<()> {
    history_db::clear(&state.db, &principal.user_id).await?;
    Ok(())
}
