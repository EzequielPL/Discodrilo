use std::net::SocketAddr;
use std::process::ExitCode;

use discodrilo::clock::Clock;
use discodrilo::config::Config;
use discodrilo::{maintenance, privileges, text, AppState};
use tracing_subscriber::EnvFilter;

/// Filtro del log si no hay `RUST_LOG`: rmcp solo avisa de lo anómalo.
const DEFAULT_LOG_FILTER: &str = "info,rmcp=warn";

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
    match runtime.block_on(run(config)) {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            tracing::error!(%error, "Discodrilo se detuvo con un error");
            ExitCode::FAILURE
        }
    }
}

async fn run(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let port = config.port;
    let state = AppState::initialize(config, Clock::System).await?;
    maintenance::spawn(state.clone());

    let listener = tokio::net::TcpListener::bind(("0.0.0.0", port)).await?;
    tracing::info!(port, "Discodrilo escuchando");
    axum::serve(
        listener,
        discodrilo::app(state.clone()).into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown_signal())
    .await?;
    state.db.close().await;
    Ok(())
}

/// Espera Ctrl-C o SIGTERM. Si una señal no se puede registrar, esa rama no termina
/// nunca, para no apagar el servidor nada más arrancar.
async fn shutdown_signal() {
    let ctrl_c = async {
        if tokio::signal::ctrl_c().await.is_err() {
            std::future::pending::<()>().await;
        }
    };

    #[cfg(unix)]
    let terminate = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut signal) => {
                signal.recv().await;
            }
            Err(_) => std::future::pending::<()>().await,
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        () = ctrl_c => {},
        () = terminate => {},
    }
}
