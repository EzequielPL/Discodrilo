//! Pool SQLite (sqlx), WAL, claves foráneas y migraciones de `backend/migrations`.
//! Único módulo que ejecuta SQL; los dominios usan sus repositorios.

pub mod permissions;
pub mod sessions;
pub mod shares;
pub mod tokens;
pub mod trash;
pub mod updates;
pub mod upload_history;
pub mod uploads;
pub mod users;

use std::path::Path;
use std::str::FromStr;
use std::time::Duration;

use base64::Engine;
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous};
use sqlx::SqlitePool;
use time::format_description::FormatItem;
use time::macros::format_description;
use time::{OffsetDateTime, PrimitiveDateTime};

/// Nombre del archivo de base de datos dentro de `/data`.
pub const DATABASE_FILE: &str = "discodrilo.db";

static MIGRATOR: sqlx::migrate::Migrator = sqlx::migrate!("./migrations");

#[derive(Debug, Clone)]
pub struct Db {
    pool: SqlitePool,
}

/// Espera máxima por una conexión libre del pool en producción (el valor por
/// defecto de sqlx, explícito). Agotarla da `PoolTimedOut`.
pub const ACQUIRE_TIMEOUT: Duration = Duration::from_secs(30);

impl Db {
    /// Abre (o crea) la base de datos en `data_dir` y aplica las migraciones.
    pub async fn open(data_dir: &Path) -> Result<Self, sqlx::Error> {
        Self::open_with_acquire_timeout(data_dir, ACQUIRE_TIMEOUT).await
    }

    /// Como [`Db::open`] con otra espera por conexión (las pruebas, con muchas
    /// bases en paralelo y E/S lenta, usan una mayor).
    pub async fn open_with_acquire_timeout(
        data_dir: &Path,
        acquire_timeout: Duration,
    ) -> Result<Self, sqlx::Error> {
        let options = SqliteConnectOptions::from_str("sqlite:")?
            .filename(data_dir.join(DATABASE_FILE))
            .create_if_missing(true)
            .journal_mode(SqliteJournalMode::Wal)
            .synchronous(SqliteSynchronous::Normal)
            .foreign_keys(true)
            .busy_timeout(Duration::from_secs(5));
        let pool = SqlitePoolOptions::new()
            .max_connections(8)
            .acquire_timeout(acquire_timeout)
            .connect_with(options)
            .await?;
        MIGRATOR.run(&pool).await?;
        Ok(Self { pool })
    }

    pub(crate) fn pool(&self) -> &SqlitePool {
        &self.pool
    }

    pub async fn close(&self) {
        self.pool.close().await;
    }
}

const TIMESTAMP: &[FormatItem<'static>] =
    format_description!("[year]-[month]-[day]T[hour]:[minute]:[second].[subsecond digits:3]Z");

/// Formato fijo de la migración: `YYYY-MM-DDTHH:MM:SS.sssZ`, siempre en UTC, para
/// que comparar texto equivalga a comparar fechas.
pub fn timestamp(at: OffsetDateTime) -> String {
    let utc = at.to_offset(time::UtcOffset::UTC);
    utc.format(TIMESTAMP).unwrap_or_else(|_| {
        // Solo falla con años fuera de 0..=9999, imposibles con un reloj real.
        "9999-12-31T23:59:59.999Z".to_owned()
    })
}

/// Inversa de [`timestamp`].
pub fn parse_timestamp(value: &str) -> Option<OffsetDateTime> {
    PrimitiveDateTime::parse(value, TIMESTAMP)
        .ok()
        .map(PrimitiveDateTime::assume_utc)
}

/// Identificador opaco: 16 bytes aleatorios en base64url.
pub fn new_id() -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(random_bytes::<16>())
}

/// Bytes del generador del sistema operativo.
pub fn random_bytes<const N: usize>() -> [u8; N] {
    let mut buf = [0u8; N];
    // Sin aleatoriedad del sistema no se pueden emitir sesiones ni tokens seguros.
    #[allow(clippy::expect_used)]
    getrandom::fill(&mut buf).expect("generador aleatorio del sistema no disponible");
    buf
}

#[cfg(test)]
mod tests {
    use super::*;
    use time::macros::datetime;

    #[test]
    fn timestamps_have_fixed_format_and_round_trip() {
        let at = datetime!(2026-12-06 01:02:03.4567 UTC);
        let text = timestamp(at);
        assert_eq!(text, "2026-12-06T01:02:03.456Z");
        assert_eq!(
            parse_timestamp(&text),
            Some(datetime!(2026-12-06 01:02:03.456 UTC))
        );
    }

    #[test]
    fn timestamps_are_converted_to_utc() {
        let at = datetime!(2026-12-05 21:00:00 -4);
        assert_eq!(timestamp(at), "2026-12-06T01:00:00.000Z");
    }

    #[test]
    fn ids_are_unique_and_url_safe() {
        let a = new_id();
        assert_eq!(a.len(), 22);
        assert_ne!(a, new_id());
        assert!(a
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_'));
    }
}
