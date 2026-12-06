//! Tareas Tokio del mismo proceso: caducidad de sesiones, subidas abandonadas
//! (24 h), purga de papelera (30 días) y reconciliación SQLite ↔ disco al arrancar.
//!
//! Fase 1: sesiones caducadas y contadores de bloqueo de login.

use std::time::Duration;

use tokio::time::MissedTickBehavior;

use crate::db::{self, sessions};
use crate::AppState;

const INTERVAL: Duration = Duration::from_secs(60 * 60);

/// Lanza la tarea periódica. Termina cuando termina el runtime.
pub fn spawn(state: AppState) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(INTERVAL);
        interval.set_missed_tick_behavior(MissedTickBehavior::Delay);
        loop {
            interval.tick().await;
            run_once(&state).await;
        }
    })
}

pub async fn run_once(state: &AppState) {
    let now = state.clock.now();
    match sessions::delete_expired(&state.db, &db::timestamp(now)).await {
        Ok(0) => {}
        Ok(removed) => tracing::info!(removed, "sesiones caducadas eliminadas"),
        Err(error) => tracing::warn!(%error, "no se pudieron limpiar las sesiones"),
    }
    state.lockout.prune(now);
}
