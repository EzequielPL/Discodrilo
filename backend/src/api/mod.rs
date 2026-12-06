//! Adaptador REST bajo `/api/v1`. Los handlers solo traducen HTTP ↔ servicios de
//! dominio. Contrato: docs/api/openapi.yaml.

use axum::Router;

pub fn router() -> Router {
    Router::new()
}
