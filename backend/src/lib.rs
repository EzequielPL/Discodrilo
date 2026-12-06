//! Discodrilo: un binario que sirve la SPA embebida, la API REST (`/api/v1`) y el
//! servidor MCP (`/mcp`) en el mismo puerto.
//!
//! Capas: `api` y `mcp` son adaptadores; los módulos de dominio contienen la
//! lógica y piden autorización a `permissions`; solo `filesystem` toca `/shares`
//! y solo `db` toca SQLite.

pub mod config;
pub mod error;

// Adaptadores de entrada.
pub mod api;
pub mod mcp;
pub mod web;

// Núcleo transversal.
pub mod auth;
pub mod db;
pub mod filesystem;
pub mod permissions;

// Dominios.
pub mod downloads;
pub mod preview;
pub mod search;
pub mod shares;
pub mod trash;
pub mod uploads;
pub mod users;

// Tareas en segundo plano dentro del mismo proceso.
pub mod maintenance;

use axum::Router;
use config::Config;

/// Construye el router completo de la aplicación.
pub fn app(_config: Config) -> Router {
    Router::new().nest("/api/v1", api::router())
}
