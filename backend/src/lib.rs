//! Discodrilo: un binario que sirve la SPA embebida, la API REST (`/api/v1`) y el
//! servidor MCP (`/mcp`) en el mismo puerto.
//!
//! Capas: `api` y `mcp` son adaptadores; los módulos de dominio contienen la
//! lógica y piden autorización a `permissions`; solo `filesystem` toca `/shares`
//! y solo `db` toca SQLite.

pub mod clock;
pub mod config;
pub mod error;
pub mod privileges;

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
pub mod text;
pub mod trash;
pub mod updates;
pub mod uploads;
pub mod users;

// Tareas en segundo plano dentro del mismo proceso.
pub mod maintenance;

use std::sync::atomic::AtomicBool;
use std::sync::Arc;

use axum::Router;

use clock::Clock;
use config::Config;

/// Estado compartido por los adaptadores. Clonarlo es barato.
#[derive(Debug, Clone)]
pub struct AppState {
    pub config: Arc<Config>,
    pub db: db::Db,
    pub clock: Clock,
    pub hasher: auth::password::Hasher,
    pub lockout: Arc<auth::lockout::Lockout>,
    /// Carpetas compartidas; el admin las cambia sin reiniciar (ADR 0034).
    pub shares: shares::SharedRegistry,
    /// Caché de «ya existe algún usuario» (RF-1).
    pub has_users: Arc<AtomicBool>,
    /// Turnos de búsqueda simultánea en todo el servidor (ADR 0024 §6).
    pub search_slots: Arc<tokio::sync::Semaphore>,
    /// Turnos de escritura de ZIP simultánea en todo el servidor.
    pub archive_slots: Arc<tokio::sync::Semaphore>,
    /// Descargas ZIP pendientes del segundo paso (ADR 0019).
    pub archives: Arc<downloads::ArchiveStore>,
    /// Subidas con una petición que escribe o publica en curso (ADR 0026 §7).
    pub upload_locks: Arc<uploads::Locks>,
    /// Extracción de texto PDF en subprocesos, de uno en uno (ADR 0022, 0029).
    pub pdf: Arc<text::pdf::Extractor>,
    /// Peticiones `/mcp` atendidas a la vez (ADR 0028 §11).
    pub mcp_slots: Arc<tokio::sync::Semaphore>,
    /// Consultas de la última versión, de una en una (ADR 0031).
    pub update_check: Arc<tokio::sync::Mutex<()>>,
}

impl AppState {
    /// Abre la base de datos, aplica migraciones, detecta los shares y concilia la
    /// papelera y las subidas.
    pub async fn initialize(config: Config, clock: Clock) -> Result<Self, sqlx::Error> {
        let db = db::Db::open(&config.data_dir).await?;
        Self::initialize_with_db(config, clock, db).await
    }

    /// Como [`AppState::initialize`] sobre una base de datos ya abierta (las
    /// pruebas la abren con otra espera por conexión).
    pub async fn initialize_with_db(
        config: Config,
        clock: Clock,
        db: db::Db,
    ) -> Result<Self, sqlx::Error> {
        let now = db::timestamp(clock.now());
        let shares = shares::Registry::discover(&db, &config.shares_dir, &now).await?;
        let has_users = db::users::any_exists(&db).await?;
        let state = Self {
            config: Arc::new(config),
            db,
            clock,
            hasher: auth::password::Hasher::default(),
            lockout: Arc::default(),
            shares: shares::SharedRegistry::new(shares),
            has_users: Arc::new(AtomicBool::new(has_users)),
            search_slots: Arc::new(tokio::sync::Semaphore::new(search::MAX_CONCURRENT)),
            archive_slots: Arc::new(tokio::sync::Semaphore::new(
                downloads::archive::MAX_CONCURRENT_ARCHIVES,
            )),
            archives: Arc::default(),
            upload_locks: Arc::default(),
            pdf: Arc::new(text::pdf::Extractor::from_current_exe()),
            mcp_slots: Arc::new(tokio::sync::Semaphore::new(mcp::MAX_CONCURRENT_REQUESTS)),
            update_check: Arc::default(),
        };
        // Completa o deshace las operaciones de papelera interrumpidas (ADR 0025).
        trash::reconcile(&state).await;
        // Ajusta las subidas interrumpidas al estado real del disco (ADR 0026 §9).
        uploads::reconcile(&state).await;
        Ok(state)
    }
}

/// Construye el router completo de la aplicación.
pub fn app(state: AppState) -> Router {
    Router::new()
        .nest("/api/v1", api::router(state.clone()))
        .merge(mcp::router(state.clone()))
        .merge(web::router())
        .with_state(state)
}
