//! Contraseñas con argon2id (parámetros OWASP) y como máximo dos cálculos a la vez
//! (ADR 0023). El cálculo corre fuera del executor.

use std::sync::Arc;

use argon2::password_hash::{PasswordHash, PasswordHasher as _, PasswordVerifier as _, SaltString};
use argon2::Argon2;
use tokio::sync::{OnceCell, Semaphore};

use crate::db::random_bytes;
use crate::error::{AppError, AppResult};

pub const MIN_LENGTH: usize = 8;
pub const MAX_LENGTH: usize = 1024;
const MAX_CONCURRENT: usize = 2;

/// Valida una contraseña nueva. Las contraseñas no se normalizan (ADR 0010).
pub fn validate(password: &str) -> AppResult<()> {
    let length = password.chars().count();
    if length < MIN_LENGTH {
        return Err(AppError::invalid(format!(
            "La contraseña debe tener al menos {MIN_LENGTH} caracteres."
        )));
    }
    if length > MAX_LENGTH {
        return Err(AppError::invalid(format!(
            "La contraseña no puede superar {MAX_LENGTH} caracteres."
        )));
    }
    Ok(())
}

#[derive(Debug, Clone)]
pub struct Hasher {
    permits: Arc<Semaphore>,
    /// Hash de referencia para verificar logins de usuarios inexistentes con el
    /// mismo coste que los reales.
    dummy: Arc<OnceCell<String>>,
}

impl Default for Hasher {
    fn default() -> Self {
        Self {
            permits: Arc::new(Semaphore::new(MAX_CONCURRENT)),
            dummy: Arc::new(OnceCell::new()),
        }
    }
}

impl Hasher {
    pub async fn hash(&self, password: &str) -> AppResult<String> {
        let password = password.to_owned();
        self.run(move || {
            let salt = SaltString::encode_b64(&random_bytes::<16>()).map_err(AppError::internal)?;
            Argon2::default()
                .hash_password(password.as_bytes(), &salt)
                .map(|hash| hash.to_string())
                .map_err(AppError::internal)
        })
        .await
    }

    /// Verifica `password` contra `hash`. Sin hash (usuario inexistente) verifica
    /// contra un hash de referencia y devuelve `false`.
    pub async fn verify(&self, password: &str, hash: Option<&str>) -> AppResult<bool> {
        if password.chars().count() > MAX_LENGTH {
            return Ok(false);
        }
        let (stored, real) = match hash {
            Some(hash) => (hash.to_owned(), true),
            None => {
                let dummy = self
                    .dummy
                    .get_or_try_init(|| async {
                        let random = random_bytes::<16>();
                        self.hash(&String::from_utf8_lossy(&random)).await
                    })
                    .await?;
                (dummy.clone(), false)
            }
        };
        let password = password.to_owned();
        let matches = self
            .run(move || {
                let parsed = PasswordHash::new(&stored).map_err(AppError::internal)?;
                Ok(Argon2::default()
                    .verify_password(password.as_bytes(), &parsed)
                    .is_ok())
            })
            .await?;
        Ok(matches && real)
    }

    async fn run<T: Send + 'static>(
        &self,
        work: impl FnOnce() -> AppResult<T> + Send + 'static,
    ) -> AppResult<T> {
        let _permit = self.permits.acquire().await.map_err(AppError::internal)?;
        tokio::task::spawn_blocking(work)
            .await
            .map_err(AppError::internal)?
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_length_in_characters() {
        assert!(validate("1234567").is_err());
        assert!(validate("ñññññññ").is_err());
        assert!(validate("12345678").is_ok());
        assert!(validate(&"x".repeat(MAX_LENGTH)).is_ok());
        assert!(validate(&"x".repeat(MAX_LENGTH + 1)).is_err());
    }

    #[tokio::test]
    async fn hashes_with_argon2id_and_verifies() {
        let hasher = Hasher::default();
        let hash = hasher.hash("contraseña segura").await.expect("hash");
        assert!(hash.starts_with("$argon2id$v=19$m=19456,t=2,p=1$"));
        assert!(hasher
            .verify("contraseña segura", Some(&hash))
            .await
            .expect("verifica"));
        assert!(!hasher
            .verify("Contraseña segura", Some(&hash))
            .await
            .expect("verifica"));
        assert!(!hasher
            .verify("contraseña segura", None)
            .await
            .expect("verifica"));
    }
}
