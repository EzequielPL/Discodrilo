//! Tareas Tokio del mismo proceso: caducidad de sesiones, subidas abandonadas
//! (24 h), purga de papelera (30 días) y reconciliación SQLite ↔ disco al arrancar.
//!
//! Fase 1: sesiones caducadas y contadores de bloqueo de login.
//! Fase 3: purga de la papelera a los 30 días (la conciliación se hace al arrancar,
//! en `AppState::initialize`).
//! Fase 4: subidas sin actividad en 24 h y restos de staging sin registro
//! (ADR 0026 §8).
//! 1.1.1: consulta diaria de la última versión publicada (ADR 0031).

use std::time::Duration;

use tokio::time::MissedTickBehavior;

use crate::db::{self, sessions};
use crate::{trash, updates, uploads, AppState};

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
    let purged = trash::purge_expired(state).await;
    if purged.purged > 0 || purged.failed > 0 {
        tracing::info!(
            purged = purged.purged,
            failed = purged.failed,
            "purga automática de la papelera"
        );
    }
    let cleaned = uploads::cleanup(state).await;
    if cleaned != uploads::CleanupOutcome::default() {
        tracing::info!(
            expired = cleaned.expired,
            leftovers = cleaned.leftovers,
            failed = cleaned.failed,
            "limpieza de subidas"
        );
    }
    // La última, porque espera a la red. El servicio ya registra por qué falla.
    let _ = updates::check_if_due(state).await;
}
