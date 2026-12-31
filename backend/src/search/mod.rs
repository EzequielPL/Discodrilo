//! Búsqueda recursiva por nombre sin mayúsculas ni acentos, sin índice,
//! máximo 200 resultados y 10 s (RF-10, ADR 0024).
//!
//! Como mucho [`MAX_CONCURRENT`] búsquedas a la vez en el servidor; la que llega
//! después espera turno y la espera cuenta dentro de los 10 s. Si el cliente
//! cancela (se suelta el futuro), el recorrido se detiene.
//!
//! Mira primero lo menos profundo, empezando por la carpeta abierta: si se acaba el
//! tiempo, lo que falta por mirar es lo más lejano.

use std::ops::ControlFlow;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::Serialize;
use unicode_normalization::char::is_combining_mark;
use unicode_normalization::UnicodeNormalization;

use crate::auth::Principal;
use crate::error::{AppError, AppResult};
use crate::filesystem::{Entry, FsResult, PathError, SharePath, ShareRoot, Step};
use crate::permissions::Capability;
use crate::shares;
use crate::AppState;

/// Resultados como máximo por búsqueda.
pub const MAX_RESULTS: usize = 200;
/// Tiempo máximo de una búsqueda, incluida la espera de turno.
pub const TIME_LIMIT: Duration = Duration::from_secs(10);
/// Búsquedas simultáneas en todo el servidor.
pub const MAX_CONCURRENT: usize = 4;
/// Longitud máxima de la consulta en caracteres.
pub const MAX_QUERY_CHARS: usize = 255;

/// Motivo por el que una búsqueda devolvió resultados incompletos.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum LimitReason {
    Count,
    Timeout,
}

#[derive(Debug, Clone)]
pub struct SearchOutcome {
    /// Consulta tal como se buscó (sin espacios al principio ni al final).
    pub query: String,
    pub results: Vec<Entry>,
    pub truncated: bool,
    pub limit_reason: Option<LimitReason>,
}

/// Límites de un recorrido (configurables para las pruebas).
#[derive(Debug, Clone, Copy)]
pub struct Limits {
    pub max_results: usize,
    pub deadline: Instant,
}

/// Texto para comparar: NFKD, sin marcas combinantes y en minúsculas.
pub fn fold(text: &str) -> String {
    text.nfkd()
        .filter(|c| !is_combining_mark(*c))
        .flat_map(char::to_lowercase)
        .collect()
}

/// Clave para ordenar por nombre: como [`fold`], pero con los números por su valor
/// («Capítulo 2» antes que «Capítulo 10»). A igualdad, por el texto y por el nombre
/// exacto, así que dos nombres distintos nunca empatan (ADR 0024 §16).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NameKey {
    folded: String,
    name: String,
}

impl NameKey {
    pub fn new(name: &str) -> Self {
        Self {
            folded: fold(name),
            name: name.to_owned(),
        }
    }

    pub fn name(&self) -> &str {
        &self.name
    }
}

impl Ord for NameKey {
    fn cmp(&self, other: &Self) -> std::cmp::Ordering {
        natural_cmp(&self.folded, &other.folded)
            .then_with(|| self.folded.cmp(&other.folded))
            .then_with(|| self.name.cmp(&other.name))
    }
}

impl PartialOrd for NameKey {
    fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(other))
    }
}

/// Compara carácter a carácter y, donde los dos tienen cifras, el número entero. Se
/// compara por longitud y texto, sin convertirlo: no hay número demasiado largo.
fn natural_cmp(a: &str, b: &str) -> std::cmp::Ordering {
    /// Separa las cifras del principio, sin los ceros a la izquierda.
    fn number(text: &str) -> (&str, &str) {
        let end = text
            .find(|c: char| !c.is_ascii_digit())
            .unwrap_or(text.len());
        (text[..end].trim_start_matches('0'), &text[end..])
    }

    let (mut a, mut b) = (a, b);
    loop {
        let (Some(x), Some(y)) = (a.chars().next(), b.chars().next()) else {
            return a.len().cmp(&b.len());
        };
        let step = if x.is_ascii_digit() && y.is_ascii_digit() {
            let ((m, rest_a), (n, rest_b)) = (number(a), number(b));
            (a, b) = (rest_a, rest_b);
            m.len().cmp(&n.len()).then_with(|| m.cmp(n))
        } else {
            (a, b) = (&a[x.len_utf8()..], &b[y.len_utf8()..]);
            x.cmp(&y)
        };
        if step.is_ne() {
            return step;
        }
    }
}

/// Valida la consulta: de 1 a 255 caracteres tras quitar espacios exteriores.
pub fn validate_query(raw: &str) -> AppResult<String> {
    let query = raw.trim();
    let chars = query.chars().count();
    if chars == 0 || chars > MAX_QUERY_CHARS {
        return Err(AppError::invalid(
            "La búsqueda debe tener entre 1 y 255 caracteres.",
        ));
    }
    Ok(query.to_owned())
}

/// Carpeta por la que empezar. Una oculta o del sistema es como si no existiera: se
/// empieza por la raíz.
fn parse_start(raw: &str) -> AppResult<SharePath> {
    match SharePath::parse(raw) {
        Err(PathError::Hidden | PathError::System) => Ok(SharePath::root()),
        parsed => Ok(parsed?),
    }
}

/// Busca `query` en todo el share, empezando por la carpeta `from` (`""`, la raíz).
pub async fn search(
    state: &AppState,
    principal: &Principal,
    share_id: &str,
    query: &str,
    from: &str,
) -> AppResult<SearchOutcome> {
    search_within(state, principal, share_id, query, from, TIME_LIMIT).await
}

/// [`search`] con un límite de tiempo explícito.
pub async fn search_within(
    state: &AppState,
    principal: &Principal,
    share_id: &str,
    query: &str,
    from: &str,
    time_limit: Duration,
) -> AppResult<SearchOutcome> {
    let started = Instant::now();
    let access = shares::access(state, principal, share_id, Capability::Read).await?;
    let query = validate_query(query)?;
    let from = parse_start(from)?;
    let deadline = started + time_limit;

    let permit =
        match tokio::time::timeout_at(deadline.into(), state.search_slots.clone().acquire_owned())
            .await
        {
            Ok(permit) => permit.map_err(AppError::internal)?,
            // Se agotó el tiempo esperando turno.
            Err(_) => return Ok(timed_out(query)),
        };

    let cancel = CancelOnDrop::default();
    let flag = cancel.0.clone();
    let needle = fold(&query);
    let limits = Limits {
        max_results: MAX_RESULTS,
        deadline,
    };
    let found = access
        .run(move |root| {
            // El turno se libera cuando termina el recorrido, no al cancelar.
            let _permit = permit;
            walk_search(root, &from, &needle, limits, &flag)
        })
        .await?;
    drop(cancel);
    Ok(SearchOutcome {
        query,
        results: found.results,
        truncated: found.limit_reason.is_some(),
        limit_reason: found.limit_reason,
    })
}

fn timed_out(query: String) -> SearchOutcome {
    SearchOutcome {
        query,
        results: Vec::new(),
        truncated: true,
        limit_reason: Some(LimitReason::Timeout),
    }
}

/// Marca la búsqueda como cancelada cuando se suelta (el cliente cortó la petición).
#[derive(Debug, Default)]
struct CancelOnDrop(Arc<AtomicBool>);

impl Drop for CancelOnDrop {
    fn drop(&mut self) {
        self.0.store(true, Ordering::Relaxed);
    }
}

/// Resultado de un recorrido.
#[derive(Debug, Default)]
pub struct Found {
    pub results: Vec<Entry>,
    pub limit_reason: Option<LimitReason>,
    pub cancelled: bool,
}

/// Recorre el share desde `from` buscando `needle` (ya normalizada con [`fold`]) en los
/// nombres. No entra en symlinks a carpetas ni en ocultos ([`ShareRoot::walk_levels`]).
pub fn walk_search(
    root: &ShareRoot,
    from: &SharePath,
    needle: &str,
    limits: Limits,
    cancel: &AtomicBool,
) -> FsResult<Found> {
    let mut found = Found::default();
    root.walk_levels(from, &mut |step| {
        if cancel.load(Ordering::Relaxed) {
            found.cancelled = true;
            return ControlFlow::Break(());
        }
        if Instant::now() >= limits.deadline {
            found.limit_reason = Some(LimitReason::Timeout);
            return ControlFlow::Break(());
        }
        let Step::Item(item) = step else {
            return ControlFlow::Continue(());
        };
        if !fold(item.name).contains(needle) {
            return ControlFlow::Continue(());
        }
        let Some(entry) = item.entry() else {
            return ControlFlow::Continue(());
        };
        if found.results.len() >= limits.max_results {
            // Hay al menos uno más de los que se devuelven.
            found.limit_reason = Some(LimitReason::Count);
            return ControlFlow::Break(());
        }
        found.results.push(entry);
        ControlFlow::Continue(())
    })?;
    Ok(found)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(files: &[&str]) -> (tempfile::TempDir, ShareRoot) {
        let tmp = tempfile::tempdir().expect("tmp");
        for file in files {
            let path = tmp.path().join(file);
            std::fs::create_dir_all(path.parent().expect("padre")).expect("dirs");
            std::fs::write(path, b"x").expect("archivo");
        }
        let root = ShareRoot::open(tmp.path()).expect("abre");
        (tmp, root)
    }

    fn limits(max_results: usize, time: Duration) -> Limits {
        Limits {
            max_results,
            deadline: Instant::now() + time,
        }
    }

    #[test]
    fn folding_ignores_case_and_accents() {
        assert_eq!(fold("CANCIÓN"), "cancion");
        assert_eq!(fold("Ñandú"), "nandu");
        assert!(fold("Mi canción favorita.mp3").contains(&fold("CANCION")));
        // Compatibilidad NFKD: ligaduras y anchos completos.
        assert_eq!(fold("ﬁ"), "fi");
        assert_eq!(fold("ＡＢＣ"), "abc");
    }

    #[test]
    fn names_sort_numbers_by_value() {
        let sorted = |names: &[&str]| {
            let mut keys: Vec<_> = names.iter().map(|name| NameKey::new(name)).collect();
            keys.sort();
            keys.iter()
                .map(|key| key.name().to_owned())
                .collect::<Vec<_>>()
        };
        assert_eq!(
            sorted(&["10.mp3", "2.mp3", "1.mp3", "11.mp3"]),
            ["1.mp3", "2.mp3", "10.mp3", "11.mp3"]
        );
        assert_eq!(
            sorted(&["Capítulo 10", "capitulo 9", "CAPÍTULO 1", "Capítulo"]),
            ["Capítulo", "CAPÍTULO 1", "capitulo 9", "Capítulo 10"]
        );
        // Varios números, cifras y letras en el mismo sitio, y fechas.
        assert_eq!(
            sorted(&["s1e10", "s1e2", "s10e1", "s2e1", "se"]),
            ["s1e2", "s1e10", "s2e1", "s10e1", "se"]
        );
        assert_eq!(
            sorted(&["2025-10-01", "2025-09-30", "2024-12-31"]),
            ["2024-12-31", "2025-09-30", "2025-10-01"]
        );
        // Con ceros vale lo mismo: desempata el texto. «²» se compara como 2 (NFKD).
        assert_eq!(sorted(&["1", "01", "001", "2"]), ["001", "01", "1", "2"]);
        assert_eq!(sorted(&["m²", "m10", "m1"]), ["m1", "m²", "m10"]);
        // Más cifras de las que caben en un entero.
        let (big, bigger) = ("9".repeat(80), format!("1{}", "0".repeat(80)));
        assert_eq!(
            sorted(&[&bigger, &big, "7"]),
            ["7", big.as_str(), bigger.as_str()]
        );
    }

    #[test]
    fn name_order_is_total() {
        // Ninguna terna rompe la transitividad (`sort` entraría en pánico).
        let names = [
            "", "0", "00", "1", "01", "1a", "a1", "a01", "a", "a-1", "a 1", "10", "2", "A1", "á1",
            "1.0", "1.00", "~", "ñ2", "ñ10",
        ];
        let keys: Vec<_> = names.iter().map(|name| NameKey::new(name)).collect();
        for a in &keys {
            for b in &keys {
                assert_eq!(a.cmp(b), b.cmp(a).reverse());
                assert_eq!(a.cmp(b).is_eq(), a.name() == b.name());
                for c in &keys {
                    if a < b && b < c {
                        assert!(a < c, "{a:?} {b:?} {c:?}");
                    }
                }
            }
        }
    }

    #[test]
    fn validates_query_length() {
        assert!(validate_query("").is_err());
        assert!(validate_query("   ").is_err());
        assert!(validate_query(&"a".repeat(256)).is_err());
        assert_eq!(validate_query(" á ").expect("válida"), "á");
        assert!(validate_query(&"ñ".repeat(255)).is_ok());
    }

    #[test]
    fn finds_recursively_without_hidden() {
        let (_tmp, root) = fixture(&["a/Canción.txt", "b/c/cancion2", ".oculto/cancion", "otro"]);
        let found = walk_search(
            &root,
            &SharePath::root(),
            &fold("CANCION"),
            limits(10, TIME_LIMIT),
            &AtomicBool::new(false),
        )
        .expect("busca");
        let mut paths: Vec<_> = found.results.iter().map(|e| e.path.to_string()).collect();
        paths.sort();
        assert_eq!(paths, ["a/Canción.txt", "b/c/cancion2"]);
        assert_eq!(found.limit_reason, None);
    }

    #[test]
    fn stops_at_count_only_if_there_are_more() {
        let (_tmp, root) = fixture(&["x1", "x2", "x3"]);
        let cancel = AtomicBool::new(false);
        let exact = walk_search(
            &root,
            &SharePath::root(),
            "x",
            limits(3, TIME_LIMIT),
            &cancel,
        )
        .expect("busca");
        assert_eq!((exact.results.len(), exact.limit_reason), (3, None));
        let more = walk_search(
            &root,
            &SharePath::root(),
            "x",
            limits(2, TIME_LIMIT),
            &cancel,
        )
        .expect("busca");
        assert_eq!(
            (more.results.len(), more.limit_reason),
            (2, Some(LimitReason::Count))
        );
    }

    #[test]
    fn the_open_folder_and_the_shallowest_come_first() {
        let (_tmp, root) = fixture(&["a/b/c/x-lejos", "a/x-cerca", "z/y/x-abierta"]);
        let cancel = AtomicBool::new(false);
        let paths = |from: &str, max| {
            let from = parse_start(from).expect("ruta");
            walk_search(&root, &from, "x-", limits(max, TIME_LIMIT), &cancel)
                .expect("busca")
                .results
                .iter()
                .map(|e| e.path.to_string())
                .collect::<Vec<_>>()
        };
        assert_eq!(
            paths("", 9),
            ["a/x-cerca", "z/y/x-abierta", "a/b/c/x-lejos"]
        );
        assert_eq!(paths("z/y", 1), ["z/y/x-abierta"]);
        assert_eq!(
            paths("z/y", 9),
            ["z/y/x-abierta", "a/x-cerca", "a/b/c/x-lejos"]
        );
        assert_eq!(paths(".oculta", 9), paths("", 9));
        assert!(parse_start("../a").is_err());
    }

    #[test]
    fn stops_at_deadline() {
        let (_tmp, root) = fixture(&["x1", "x2"]);
        let found = walk_search(
            &root,
            &SharePath::root(),
            "x",
            limits(10, Duration::ZERO),
            &AtomicBool::new(false),
        )
        .expect("busca");
        assert!(found.results.is_empty());
        assert_eq!(found.limit_reason, Some(LimitReason::Timeout));
    }

    #[test]
    fn stops_when_cancelled() {
        let (_tmp, root) = fixture(&["x1", "x2"]);
        let found = walk_search(
            &root,
            &SharePath::root(),
            "x",
            limits(10, TIME_LIMIT),
            &AtomicBool::new(true),
        )
        .expect("busca");
        assert!(found.cancelled);
        assert!(found.results.is_empty());
    }

    #[test]
    fn cancel_guard_sets_flag_on_drop() {
        let guard = CancelOnDrop::default();
        let flag = guard.0.clone();
        assert!(!flag.load(Ordering::Relaxed));
        drop(guard);
        assert!(flag.load(Ordering::Relaxed));
    }
}
