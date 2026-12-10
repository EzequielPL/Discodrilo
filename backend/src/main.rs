use std::future::IntoFuture;
use std::net::SocketAddr;
use std::process::ExitCode;
use std::time::Duration;

use discodrilo::clock::Clock;
use discodrilo::config::Config;
use discodrilo::{maintenance, privileges, text, AppState};
use tracing_subscriber::EnvFilter;

/// Filtro del log si no hay `RUST_LOG`: rmcp solo avisa de lo anómalo.
const DEFAULT_LOG_FILTER: &str = "info,rmcp=warn";

/// Parada ordenada (ADR 0030 §3): tras `SIGTERM`/`SIGINT` se deja de aceptar
/// conexiones y se espera como mucho este plazo a las peticiones en curso; al
/// vencer, las descargas y subidas largas se cortan (las subidas tus se reanudan).
/// Es menor que los 10 s que `docker stop` espera antes del `SIGKILL`, para que
/// quede margen para cerrar SQLite.
const SHUTDOWN_GRACE: Duration = Duration::from_secs(8);
/// Espera máxima a que el pool devuelva sus conexiones y SQLite se cierre.
const DB_CLOSE_TIMEOUT: Duration = Duration::from_secs(1);
/// Espera máxima a las tareas bloqueantes al destruir el runtime.
const RUNTIME_SHUTDOWN_TIMEOUT: Duration = Duration::from_millis(500);

fn main() -> ExitCode {
    // Hijo de extracción PDF (ADR 0029): antes que nada, sin configuración,
    // privilegios, runtime ni acceso a /data o /shares.
    if std::env::args_os()
        .nth(1)
        .is_some_and(|arg| arg == text::pdf::SUBCOMMAND)
    {
        return text::pdf_child::run();
    }

    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| DEFAULT_LOG_FILTER.into()),
        )
        .init();

    let config = match Config::from_env() {
        Ok(config) => config,
        Err(error) => {
            tracing::error!(%error, "configuración inválida");
            return ExitCode::FAILURE;
        }
    };
    // Antes de crear el runtime: un solo hilo al cambiar de usuario.
    if let Err(error) = privileges::prepare(&config) {
        tracing::error!(%error, "no se pudo preparar el proceso");
        return ExitCode::FAILURE;
    }
    let runtime = match tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
    {
        Ok(runtime) => runtime,
        Err(error) => {
            tracing::error!(%error, "no se pudo crear el runtime");
            return ExitCode::FAILURE;
        }
    };
    let result = runtime.block_on(run(config));
    // Sin esperar sin límite a tareas bloqueantes (copias, escrituras) que sigan
    // vivas tras el plazo; las conexiones cortadas se descartan aquí y sus hijos
    // de extracción PDF mueren con ellas (`kill_on_drop`, `PDEATHSIG`).
    runtime.shutdown_timeout(RUNTIME_SHUTDOWN_TIMEOUT);
    match result {
        Ok(()) => {
            tracing::info!("Discodrilo detenido");
            ExitCode::SUCCESS
        }
        Err(error) => {
            tracing::error!(%error, "Discodrilo se detuvo con un error");
            ExitCode::FAILURE
        }
    }
}

async fn run(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let port = config.port;
    let state = AppState::initialize(config, Clock::System).await?;
    let maintenance = maintenance::spawn(state.clone());

    let listener = tokio::net::TcpListener::bind(("0.0.0.0", port)).await?;
    tracing::info!(port, "Discodrilo escuchando");

    // La señal llega por aquí para que empiece a contar el plazo.
    let (stopping_tx, mut stopping_rx) = tokio::sync::watch::channel(false);
    let server = axum::serve(
        listener,
        discodrilo::app(state.clone()).into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(async move {
        shutdown_signal().await;
        tracing::info!(
            plazo_s = SHUTDOWN_GRACE.as_secs(),
            "parada solicitada: no se aceptan conexiones nuevas y se espera a las peticiones en curso"
        );
        let _ = stopping_tx.send(true);
    })
    .into_future();
    let deadline = async move {
        // Sin emisor (el servidor ya terminó) esta rama no termina nunca.
        if stopping_rx.wait_for(|stopping| *stopping).await.is_err() {
            std::future::pending::<()>().await;
        }
        tokio::time::sleep(SHUTDOWN_GRACE).await;
    };
    let served = tokio::select! {
        result = server => result,
        () = deadline => {
            tracing::warn!("plazo de parada vencido: se cortan las peticiones en curso");
            Ok(())
        }
    };

    maintenance.abort();
    // Cerrar el pool cierra las conexiones; la última hace el checkpoint del WAL.
    match tokio::time::timeout(DB_CLOSE_TIMEOUT, state.db.close()).await {
        Ok(()) => tracing::info!("base de datos cerrada"),
        Err(_) => tracing::warn!("la base de datos no se cerró a tiempo"),
    }
    served?;
    Ok(())
}

/// Espera Ctrl-C (`SIGINT`) o `SIGTERM`. Si una señal no se puede registrar, esa
/// rama no termina nunca, para no apagar el servidor nada más arrancar.
async fn shutdown_signal() {
    let ctrl_c = async {
        if tokio::signal::ctrl_c().await.is_err() {
            tracing::warn!("no se pudo escuchar SIGINT");
            std::future::pending::<()>().await;
        }
    };

    #[cfg(unix)]
    let terminate = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut signal) => {
                signal.recv().await;
            }
            Err(error) => {
                tracing::warn!(%error, "no se pudo escuchar SIGTERM");
                std::future::pending::<()>().await;
            }
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        () = ctrl_c => {},
        () = terminate => {},
    }
}
