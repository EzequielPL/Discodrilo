//! Autenticación: primer arranque (RF-1), login con bloqueo, sesiones por cookie de
//! 30 días con CSRF por cabecera (RF-2), tokens MCP con hash (RF-11).
//! Resuelve el `Principal` que usan los servicios de dominio.

pub mod lockout;
pub mod network;
pub mod password;
pub mod secrets;
pub mod tokens;

use std::net::IpAddr;
use std::sync::atomic::Ordering;

use time::{Duration, OffsetDateTime};

use crate::db::{self, sessions, users};
use crate::error::{AppError, AppResult, ErrorCode};
use crate::permissions::Role;
use crate::users::{normalize_username, validate_username, MAX_USERNAME_LENGTH};
use crate::AppState;

/// Duración de la sesión desde el último uso (RF-2, ADR 0023).
pub const SESSION_TTL: Duration = Duration::days(30);
/// Intervalo mínimo entre renovaciones de una sesión.
pub const SESSION_RENEWAL: Duration = Duration::hours(1);

/// Usuario autenticado en nombre del cual se ejecuta una operación, venga de la web
/// o de MCP. Los permisos se consultan en cada operación, nunca se guardan aquí.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Principal {
    pub user_id: String,
    pub username: String,
    pub role: Role,
}

/// Sesión web resuelta a partir de la cookie.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Session {
    pub principal: Principal,
    pub id_hash: String,
    pub csrf_token: String,
    pub expires_at: OffsetDateTime,
}

/// Sesión recién creada: `token` va en la cookie y no se guarda.
#[derive(Debug, Clone)]
pub struct NewSession {
    pub token: String,
    pub session: Session,
}

/// ¿Falta crear el primer admin? Una vez creado no vuelve a faltar: el último admin
/// no se puede borrar.
pub async fn setup_required(state: &AppState) -> AppResult<bool> {
    if state.has_users.load(Ordering::Acquire) {
        return Ok(false);
    }
    let present = users::any_exists(&state.db).await?;
    if present {
        state.has_users.store(true, Ordering::Release);
    }
    Ok(!present)
}

/// Crea el primer admin y le abre sesión (RF-1, ADR 0010).
pub async fn setup(state: &AppState, username: &str, password: &str) -> AppResult<NewSession> {
    validate_username(username)?;
    password::validate(password)?;
    if !setup_required(state).await? {
        return Err(already_configured());
    }
    let hash = state.hasher.hash(password).await?;
    let now = db::timestamp(state.clock.now());
    let id = db::new_id();
    let user = users::NewUser {
        id: &id,
        username,
        username_key: &normalize_username(username),
        password_hash: &hash,
        role: Role::Admin,
        now: &now,
    };
    match users::insert_first_admin(&state.db, &user).await? {
        users::Inserted::Done => {}
        _ => return Err(already_configured()),
    }
    state.has_users.store(true, Ordering::Release);
    tracing::info!("primer admin creado");
    create_session(
        state,
        Principal {
            user_id: id,
            username: username.to_owned(),
            role: Role::Admin,
        },
    )
    .await
}

fn already_configured() -> AppError {
    AppError::conflict("Discodrilo ya está configurado.")
}

fn locked(retry_after: u64) -> AppError {
    AppError {
        retry_after: Some(retry_after),
        ..AppError::new(
            ErrorCode::LoginLocked,
            "Demasiados intentos fallidos. Espera un minuto.",
        )
    }
}

/// Login con bloqueo por usuario + IP (ADR 0013). El mensaje de error no revela si
/// el usuario existe.
pub async fn login(
    state: &AppState,
    username: &str,
    password: &str,
    ip: IpAddr,
) -> AppResult<NewSession> {
    let invalid_credentials = || {
        AppError::new(
            ErrorCode::Unauthenticated,
            "Usuario o contraseña incorrectos.",
        )
    };
    // Un nombre imposible no existe: se rechaza sin hash ni entrada en el bloqueo,
    // que así solo guarda claves de 64 bytes como mucho (ADR 0013, memoria acotada).
    if username.len() > MAX_USERNAME_LENGTH {
        return Err(invalid_credentials());
    }
    let key = normalize_username(username);
    state
        .lockout
        .begin_attempt(&key, ip, state.clock.now())
        .map_err(locked)?;
    let user = users::find_by_key(&state.db, &key).await?;
    let valid = state
        .hasher
        .verify(password, user.as_ref().map(|u| u.password_hash.as_str()))
        .await?;
    let Some(user) = user.filter(|_| valid) else {
        if let Some(retry_after) = state.lockout.locked_for(&key, ip, state.clock.now()) {
            return Err(locked(retry_after));
        }
        return Err(invalid_credentials());
    };
    state.lockout.record_success(&key, ip);
    create_session(
        state,
        Principal {
            user_id: user.id,
            username: user.username,
            role: user.role,
        },
    )
    .await
}

async fn create_session(state: &AppState, principal: Principal) -> AppResult<NewSession> {
    let token = secrets::random_secret();
    let id_hash = secrets::sha256_hex(&token);
    let csrf_token = secrets::random_secret();
    let now = state.clock.now();
    let expires_at = now + SESSION_TTL;
    sessions::insert(
        &state.db,
        &id_hash,
        &principal.user_id,
        &csrf_token,
        &db::timestamp(now),
        &db::timestamp(expires_at),
    )
    .await?;
    Ok(NewSession {
        token,
        session: Session {
            principal,
            id_hash,
            csrf_token,
            expires_at,
        },
    })
}

/// Resuelve el token de la cookie. Devuelve la sesión y si se ha renovado (la
/// cookie debe reenviarse con el nuevo vencimiento).
pub async fn resolve_session(state: &AppState, token: &str) -> AppResult<Option<(Session, bool)>> {
    let id_hash = secrets::sha256_hex(token);
    let now = state.clock.now();
    let Some(row) = sessions::find_valid(&state.db, &id_hash, &db::timestamp(now)).await? else {
        return Ok(None);
    };
    let mut expires_at = db::parse_timestamp(&row.expires_at)
        .ok_or_else(|| AppError::internal("vencimiento de sesión ilegible"))?;
    let renewed_expiry = now + SESSION_TTL;
    let renew_before = renewed_expiry - SESSION_RENEWAL;
    // Sin nada que renovar no se escribe: un UPDATE sin filas también pide el turno de
    // escritura de SQLite, y una lectura esperaría a las subidas (ADR 0023 §12).
    let renewed = expires_at < renew_before
        && sessions::extend(
            &state.db,
            &id_hash,
            &db::timestamp(renewed_expiry),
            &db::timestamp(renew_before),
        )
        .await?;
    if renewed {
        expires_at = renewed_expiry;
    }
    Ok(Some((
        Session {
            principal: Principal {
                user_id: row.user_id,
                username: row.username,
                role: row.role,
            },
            id_hash,
            csrf_token: row.csrf_token,
            expires_at,
        },
        renewed,
    )))
}

pub async fn logout(state: &AppState, session: &Session) -> AppResult<()> {
    sessions::delete(&state.db, &session.id_hash).await?;
    Ok(())
}

/// Cambio de contraseña propio: exige la actual, cierra las demás sesiones y
/// conserva los tokens MCP (RF-2, ADR 0010). Los fallos cuentan para el bloqueo.
pub async fn change_password(
    state: &AppState,
    session: &Session,
    current: &str,
    new: &str,
    ip: IpAddr,
) -> AppResult<()> {
    password::validate(new)?;
    let principal = &session.principal;
    let key = normalize_username(&principal.username);
    state
        .lockout
        .begin_attempt(&key, ip, state.clock.now())
        .map_err(locked)?;
    let user = users::find_by_id(&state.db, &principal.user_id)
        .await?
        .ok_or_else(AppError::unauthenticated)?;
    if !state
        .hasher
        .verify(current, Some(&user.password_hash))
        .await?
    {
        if let Some(retry_after) = state.lockout.locked_for(&key, ip, state.clock.now()) {
            return Err(locked(retry_after));
        }
        return Err(AppError::invalid("La contraseña actual no es correcta."));
    }
    state.lockout.record_success(&key, ip);
    let hash = state.hasher.hash(new).await?;
    let now = db::timestamp(state.clock.now());
    users::set_password(
        &state.db,
        &principal.user_id,
        &hash,
        Some(&session.id_hash),
        &now,
    )
    .await?;
    Ok(())
}
