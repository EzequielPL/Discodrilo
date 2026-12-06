//! Bloqueo de login por (usuario normalizado, IP), en memoria (ADR 0013): 5 fallos
//! seguidos bloquean esa pareja 1 minuto; un acierto la reinicia.
//!
//! Cada intento se cuenta **al empezar**, en la misma sección crítica que comprueba
//! el bloqueo, antes de verificar la contraseña. Así, peticiones simultáneas no
//! pueden lanzar más de 5 verificaciones por pareja y minuto; un acierto descuenta
//! su intento al reiniciar la pareja.

use std::collections::HashMap;
use std::net::IpAddr;
use std::sync::{Mutex, PoisonError};

use time::{Duration, OffsetDateTime};

pub const MAX_FAILURES: u32 = 5;
pub const LOCK_DURATION: Duration = Duration::minutes(1);
/// Las parejas sin actividad durante este tiempo se olvidan.
const IDLE_EXPIRY: Duration = Duration::minutes(15);
/// Por encima de este tamaño se podan entradas en cada intento.
const PRUNE_THRESHOLD: usize = 10_000;
/// Tope duro de entradas. Las claves miden como mucho 64 bytes (nombres de usuario
/// válidos), así que la memoria queda acotada a unos pocos MB.
const HARD_LIMIT: usize = 100_000;

type Key = (String, IpAddr);

#[derive(Debug, Clone, Copy)]
struct Entry {
    attempts: u32,
    locked_until: Option<OffsetDateTime>,
    last_seen: OffsetDateTime,
}

#[derive(Debug, Default)]
pub struct Lockout {
    entries: Mutex<HashMap<Key, Entry>>,
}

/// Segundos restantes de bloqueo, redondeando hacia arriba.
fn remaining_secs(until: OffsetDateTime, now: OffsetDateTime) -> u64 {
    let millis = (until - now).whole_milliseconds().max(0);
    u64::try_from((millis + 999) / 1000)
        .unwrap_or(u64::MAX)
        .max(1)
}

impl Lockout {
    /// Reserva un intento. `Err(segundos)` si la pareja está bloqueada. El quinto
    /// intento seguido se permite, pero deja la pareja bloqueada para los siguientes.
    pub fn begin_attempt(
        &self,
        user_key: &str,
        ip: IpAddr,
        now: OffsetDateTime,
    ) -> Result<(), u64> {
        let mut entries = self.entries.lock().unwrap_or_else(PoisonError::into_inner);
        if entries.len() >= PRUNE_THRESHOLD {
            prune_locked(&mut entries, now);
        }
        let entry = entries.entry((user_key.to_owned(), ip)).or_insert(Entry {
            attempts: 0,
            locked_until: None,
            last_seen: now,
        });
        match entry.locked_until {
            Some(until) if until > now => return Err(remaining_secs(until, now)),
            Some(_) => {
                entry.locked_until = None;
                entry.attempts = 0;
            }
            None => {}
        }
        entry.attempts += 1;
        entry.last_seen = now;
        if entry.attempts >= MAX_FAILURES {
            entry.locked_until = Some(now + LOCK_DURATION);
            entry.attempts = 0;
        }
        Ok(())
    }

    /// Tras un intento fallido: segundos de bloqueo si la pareja quedó bloqueada.
    pub fn locked_for(&self, user_key: &str, ip: IpAddr, now: OffsetDateTime) -> Option<u64> {
        let entries = self.entries.lock().unwrap_or_else(PoisonError::into_inner);
        entries
            .get(&(user_key.to_owned(), ip))
            .and_then(|e| e.locked_until)
            .filter(|until| *until > now)
            .map(|until| remaining_secs(until, now))
    }

    /// Un acierto reinicia la pareja, incluido el bloqueo que pudo dejar su intento.
    pub fn record_success(&self, user_key: &str, ip: IpAddr) {
        self.entries
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .remove(&(user_key.to_owned(), ip));
    }

    /// Elimina entradas caducadas (tarea de mantenimiento).
    pub fn prune(&self, now: OffsetDateTime) {
        prune_locked(
            &mut self.entries.lock().unwrap_or_else(PoisonError::into_inner),
            now,
        );
    }

    pub fn len(&self) -> usize {
        self.entries
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

fn prune_locked(entries: &mut HashMap<Key, Entry>, now: OffsetDateTime) {
    let locked = |e: &Entry| e.locked_until.is_some_and(|until| until > now);
    entries.retain(|_, e| locked(e) || now - e.last_seen < IDLE_EXPIRY);
    if entries.len() >= HARD_LIMIT {
        entries.retain(|_, e| locked(e));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::Ipv4Addr;
    use time::macros::datetime;

    const T0: OffsetDateTime = datetime!(2026-12-06 12:00 UTC);
    const IP_A: IpAddr = IpAddr::V4(Ipv4Addr::new(192, 168, 1, 10));
    const IP_B: IpAddr = IpAddr::V4(Ipv4Addr::new(192, 168, 1, 11));

    /// Intento fallido completo, como lo hace el login.
    fn fail(
        lockout: &Lockout,
        user: &str,
        ip: IpAddr,
        now: OffsetDateTime,
    ) -> Result<Option<u64>, u64> {
        lockout.begin_attempt(user, ip, now)?;
        Ok(lockout.locked_for(user, ip, now))
    }

    #[test]
    fn five_failures_lock_for_one_minute() {
        let lockout = Lockout::default();
        for i in 0..4 {
            assert_eq!(fail(&lockout, "ana", IP_A, T0), Ok(None), "fallo {i}");
        }
        assert_eq!(fail(&lockout, "ana", IP_A, T0), Ok(Some(60)));
        assert_eq!(lockout.begin_attempt("ana", IP_A, T0), Err(60));
        assert_eq!(
            lockout.begin_attempt("ana", IP_A, T0 + Duration::seconds(59)),
            Err(1)
        );
        assert_eq!(
            lockout.begin_attempt("ana", IP_A, T0 + Duration::seconds(60)),
            Ok(())
        );
    }

    #[test]
    fn concurrent_attempts_are_counted_before_verification() {
        // Cien intentos que empiezan antes de que termine ninguno: solo pasan 5.
        let lockout = Lockout::default();
        let started = (0..100)
            .filter(|_| lockout.begin_attempt("admin", IP_A, T0).is_ok())
            .count();
        assert_eq!(started, MAX_FAILURES as usize);
    }

    #[test]
    fn lock_is_per_user_and_ip() {
        let lockout = Lockout::default();
        for _ in 0..5 {
            let _ = fail(&lockout, "ana", IP_A, T0);
        }
        assert!(lockout.begin_attempt("ana", IP_A, T0).is_err());
        assert_eq!(lockout.begin_attempt("ana", IP_B, T0), Ok(()));
        assert_eq!(lockout.begin_attempt("luis", IP_A, T0), Ok(()));
    }

    #[test]
    fn success_resets_the_counter_even_on_the_fifth_attempt() {
        let lockout = Lockout::default();
        for _ in 0..4 {
            let _ = fail(&lockout, "ana", IP_A, T0);
        }
        // Quinto intento correcto: su reserva bloquea, el acierto lo deshace.
        assert_eq!(lockout.begin_attempt("ana", IP_A, T0), Ok(()));
        lockout.record_success("ana", IP_A);
        for _ in 0..4 {
            assert_eq!(fail(&lockout, "ana", IP_A, T0), Ok(None));
        }
    }

    #[test]
    fn counter_restarts_after_lock_expires() {
        let lockout = Lockout::default();
        for _ in 0..5 {
            let _ = fail(&lockout, "ana", IP_A, T0);
        }
        let later = T0 + Duration::seconds(61);
        assert_eq!(fail(&lockout, "ana", IP_A, later), Ok(None));
    }

    #[test]
    fn idle_entries_are_pruned() {
        let lockout = Lockout::default();
        let _ = fail(&lockout, "ana", IP_A, T0);
        for _ in 0..5 {
            let _ = fail(&lockout, "luis", IP_A, T0 + Duration::minutes(15));
        }
        lockout.prune(T0 + Duration::minutes(15));
        assert_eq!(lockout.len(), 1);
        lockout.prune(T0 + Duration::minutes(31));
        assert!(lockout.is_empty());
    }
}
