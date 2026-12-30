//! Listado paginado e información de elementos (RF-4, ADR 0024 §1).
//!
//! El servidor lee y ordena la carpeta completa y devuelve páginas con un cursor
//! opaco que codifica el orden pedido y la clave de la última entrada devuelta.
//! Las carpetas van siempre primero; los nombres se comparan sin mayúsculas ni
//! acentos y con los números por su valor ([`NameKey`]); los valores ausentes van al
//! final.

use std::cmp::Ordering;

use base64::Engine;
use serde::{Deserialize, Serialize};

use super::access;
use crate::auth::Principal;
use crate::error::{AppError, AppResult};
use crate::filesystem::{Entry, EntryKind, SharePath};
use crate::permissions::Capability;
use crate::search::{fold, NameKey};
use crate::AppState;

pub const DEFAULT_LIMIT: usize = 500;
pub const MAX_LIMIT: usize = 1000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SortKey {
    #[default]
    Name,
    Size,
    Modified,
    Kind,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SortOrder {
    #[default]
    Asc,
    Desc,
}

/// Opciones de un listado ya validadas.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ListOptions {
    pub sort: SortKey,
    pub order: SortOrder,
    pub limit: usize,
    pub cursor: Option<String>,
}

impl Default for ListOptions {
    fn default() -> Self {
        Self {
            sort: SortKey::Name,
            order: SortOrder::Asc,
            limit: DEFAULT_LIMIT,
            cursor: None,
        }
    }
}

impl ListOptions {
    /// Valida los parámetros recibidos como texto (REST y MCP).
    pub fn parse(
        sort: Option<&str>,
        order: Option<&str>,
        limit: Option<&str>,
        cursor: Option<&str>,
    ) -> AppResult<Self> {
        let sort = match sort {
            None => SortKey::Name,
            Some("name") => SortKey::Name,
            Some("size") => SortKey::Size,
            Some("modified") => SortKey::Modified,
            Some("kind") => SortKey::Kind,
            Some(_) => {
                return Err(AppError::invalid(
                    "Orden no válido: usa name, size, modified o kind.",
                ))
            }
        };
        let order = match order {
            None | Some("asc") => SortOrder::Asc,
            Some("desc") => SortOrder::Desc,
            Some(_) => return Err(AppError::invalid("Sentido no válido: usa asc o desc.")),
        };
        let limit = match limit {
            None => DEFAULT_LIMIT,
            Some(raw) => raw
                .parse::<usize>()
                .ok()
                .filter(|n| (1..=MAX_LIMIT).contains(n))
                .ok_or_else(|| AppError::invalid("El límite debe estar entre 1 y 1000."))?,
        };
        Ok(Self {
            sort,
            order,
            limit,
            cursor: cursor.filter(|c| !c.is_empty()).map(str::to_owned),
        })
    }
}

/// Página de un listado.
#[derive(Debug, Clone)]
pub struct Listing {
    pub path: SharePath,
    pub entries: Vec<Entry>,
    pub next_cursor: Option<String>,
    /// Entradas visibles de la carpeta completa.
    pub total: usize,
    /// Cuántas son carpetas. Van siempre primero.
    pub folders: usize,
}

/// Lista una carpeta del share.
pub async fn list(
    state: &AppState,
    principal: &Principal,
    share_id: &str,
    path: &str,
    options: ListOptions,
) -> AppResult<Listing> {
    let access = access(state, principal, share_id, Capability::Read).await?;
    let path = SharePath::parse(path)?;
    let cursor = options
        .cursor
        .as_deref()
        .map(|raw| Cursor::decode(raw, options.sort, options.order))
        .transpose()?;
    let dir = path.clone();
    let entries = access
        .run(move |root| {
            let entry = root.entry(&dir)?;
            if entry.kind != EntryKind::Dir {
                return Err(crate::filesystem::FsError::NotADirectory);
            }
            root.list(&dir)
        })
        .await?;
    Ok(paginate(path, entries, &options, cursor.as_ref()))
}

/// Información de un elemento. La raíz se describe con el nombre del share; un
/// symlink deshabilitado se describe como en el listado.
pub async fn info(
    state: &AppState,
    principal: &Principal,
    share_id: &str,
    path: &str,
) -> AppResult<Entry> {
    let access = access(state, principal, share_id, Capability::Read).await?;
    let path = SharePath::parse(path)?;
    let mut entry = access.run(move |root| root.describe(&path)).await?;
    if entry.path.is_root() {
        entry.name = access.share.name;
    }
    Ok(entry)
}

/// Clave de ordenación de una entrada.
#[derive(Debug, Clone, PartialEq, Eq)]
struct SortItem {
    dir: bool,
    /// 0 archivo, 1 otro (las carpetas se separan con `dir`).
    kind_rank: u8,
    ext: String,
    size: Option<u64>,
    modified: Option<i128>,
    name: NameKey,
}

impl SortItem {
    fn new(dir: bool, other: bool, size: Option<u64>, modified: Option<i128>, name: &str) -> Self {
        let ext = match name.rsplit_once('.') {
            Some((stem, ext)) if !stem.is_empty() && !dir => fold(ext),
            _ => String::new(),
        };
        Self {
            dir,
            kind_rank: u8::from(other),
            ext,
            size,
            modified,
            name: NameKey::new(name),
        }
    }

    fn of(entry: &Entry) -> Self {
        Self::new(
            entry.kind == EntryKind::Dir,
            entry.kind == EntryKind::Other,
            entry.size,
            entry.modified.map(|m| m.unix_timestamp_nanos()),
            &entry.name,
        )
    }

    fn compare(&self, other: &Self, sort: SortKey, order: SortOrder) -> Ordering {
        // Carpetas primero en cualquier sentido.
        match (self.dir, other.dir) {
            (true, false) => return Ordering::Less,
            (false, true) => return Ordering::Greater,
            _ => {}
        }
        let directed = |o: Ordering| match order {
            SortOrder::Asc => o,
            SortOrder::Desc => o.reverse(),
        };
        let by_name = self.name.cmp(&other.name);
        let primary = match sort {
            SortKey::Name => directed(by_name),
            SortKey::Size => nulls_last(self.size, other.size, directed),
            SortKey::Modified => nulls_last(self.modified, other.modified, directed),
            SortKey::Kind => directed(
                self.kind_rank
                    .cmp(&other.kind_rank)
                    .then_with(|| self.ext.cmp(&other.ext)),
            ),
        };
        // El desempate es siempre A–Z: las carpetas, sin tamaño, no salen al revés.
        primary.then(by_name)
    }
}

fn nulls_last<T: Ord>(
    a: Option<T>,
    b: Option<T>,
    directed: impl Fn(Ordering) -> Ordering,
) -> Ordering {
    match (a, b) {
        (Some(a), Some(b)) => directed(a.cmp(&b)),
        (None, Some(_)) => Ordering::Greater,
        (Some(_), None) => Ordering::Less,
        (None, None) => Ordering::Equal,
    }
}

/// Contenido del cursor (JSON en base64url). Guarda el orden con el que se creó y
/// la clave de la última entrada devuelta, de modo que sigue funcionando aunque
/// esa entrada desaparezca.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Cursor {
    s: SortKey,
    o: SortOrder,
    /// Carpeta.
    d: bool,
    /// Otro tipo (deshabilitado o especial).
    x: bool,
    z: Option<u64>,
    /// Fecha en nanosegundos, como texto para no perder precisión.
    m: Option<String>,
    n: String,
}

impl Cursor {
    fn after(item: &SortItem, sort: SortKey, order: SortOrder) -> Self {
        Self {
            s: sort,
            o: order,
            d: item.dir,
            x: item.kind_rank == 1,
            z: item.size,
            m: item.modified.map(|m| m.to_string()),
            n: item.name.name().to_owned(),
        }
    }

    fn encode(&self) -> String {
        let json = serde_json::to_vec(self).unwrap_or_default();
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(json)
    }

    fn decode(raw: &str, sort: SortKey, order: SortOrder) -> AppResult<Self> {
        let malformed = || AppError::invalid("El cursor no es válido.");
        let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD
            .decode(raw)
            .map_err(|_| malformed())?;
        let cursor: Self = serde_json::from_slice(&bytes).map_err(|_| malformed())?;
        if cursor
            .m
            .as_deref()
            .is_some_and(|m| m.parse::<i128>().is_err())
        {
            return Err(malformed());
        }
        if cursor.s != sort || cursor.o != order {
            return Err(AppError::invalid(
                "El cursor pertenece a otro orden; vuelve a pedir la primera página.",
            ));
        }
        Ok(cursor)
    }

    fn item(&self) -> SortItem {
        SortItem::new(
            self.d,
            self.x,
            self.z,
            self.m.as_deref().and_then(|m| m.parse().ok()),
            &self.n,
        )
    }
}

fn paginate(
    path: SharePath,
    entries: Vec<Entry>,
    options: &ListOptions,
    cursor: Option<&Cursor>,
) -> Listing {
    let (sort, order) = (options.sort, options.order);
    let mut keyed: Vec<(SortItem, Entry)> =
        entries.into_iter().map(|e| (SortItem::of(&e), e)).collect();
    keyed.sort_by(|a, b| a.0.compare(&b.0, sort, order));
    let total = keyed.len();
    let folders = keyed.partition_point(|(item, _)| item.dir);
    let start = cursor.map_or(0, |cursor| {
        let last = cursor.item();
        keyed.partition_point(|(item, _)| item.compare(&last, sort, order) != Ordering::Greater)
    });
    let end = start.saturating_add(options.limit).min(total);
    let next_cursor = (end < total && end > start)
        .then(|| Cursor::after(&keyed[end - 1].0, sort, order).encode());
    let entries = keyed
        .into_iter()
        .skip(start)
        .take(end - start)
        .map(|(_, e)| e)
        .collect();
    Listing {
        path,
        entries,
        next_cursor,
        total,
        folders,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use time::OffsetDateTime;

    fn entry(name: &str, kind: EntryKind, size: Option<u64>, modified: Option<i64>) -> Entry {
        Entry {
            name: name.to_owned(),
            path: SharePath::root().child(name).expect("nombre"),
            kind,
            size,
            modified: modified.map(|s| OffsetDateTime::from_unix_timestamp(s).expect("fecha")),
            symlink: false,
            disabled: kind == EntryKind::Other,
        }
    }

    fn sample() -> Vec<Entry> {
        vec![
            entry("b.txt", EntryKind::File, Some(30), Some(300)),
            entry("Árbol", EntryKind::Dir, None, Some(100)),
            entry("a.mkv", EntryKind::File, Some(10), None),
            entry("zeta", EntryKind::Dir, None, Some(50)),
            entry("enlace", EntryKind::Other, None, None),
            entry("C.txt", EntryKind::File, Some(20), Some(200)),
            entry("arbol", EntryKind::File, Some(20), Some(100)),
        ]
    }

    fn names(sort: SortKey, order: SortOrder) -> Vec<String> {
        let options = ListOptions {
            sort,
            order,
            limit: MAX_LIMIT,
            cursor: None,
        };
        paginate(SharePath::root(), sample(), &options, None)
            .entries
            .into_iter()
            .map(|e| e.name)
            .collect()
    }

    #[test]
    fn sorts_by_name_with_dirs_first_ignoring_case_and_accents() {
        assert_eq!(
            names(SortKey::Name, SortOrder::Asc),
            ["Árbol", "zeta", "a.mkv", "arbol", "b.txt", "C.txt", "enlace"]
        );
        assert_eq!(
            names(SortKey::Name, SortOrder::Desc),
            ["zeta", "Árbol", "enlace", "C.txt", "b.txt", "arbol", "a.mkv"]
        );
    }

    #[test]
    fn sorts_by_size_and_date_with_nulls_last() {
        assert_eq!(
            names(SortKey::Size, SortOrder::Asc),
            ["Árbol", "zeta", "a.mkv", "arbol", "C.txt", "b.txt", "enlace"]
        );
        assert_eq!(
            names(SortKey::Size, SortOrder::Desc),
            ["Árbol", "zeta", "b.txt", "arbol", "C.txt", "a.mkv", "enlace"]
        );
        assert_eq!(
            names(SortKey::Modified, SortOrder::Asc),
            ["zeta", "Árbol", "arbol", "C.txt", "b.txt", "a.mkv", "enlace"]
        );
        assert_eq!(
            names(SortKey::Modified, SortOrder::Desc),
            ["Árbol", "zeta", "b.txt", "C.txt", "arbol", "a.mkv", "enlace"]
        );
    }

    #[test]
    fn sorts_by_kind_then_extension() {
        assert_eq!(
            names(SortKey::Kind, SortOrder::Asc),
            ["Árbol", "zeta", "arbol", "a.mkv", "b.txt", "C.txt", "enlace"]
        );
        assert_eq!(
            names(SortKey::Kind, SortOrder::Desc),
            ["Árbol", "zeta", "enlace", "b.txt", "C.txt", "a.mkv", "arbol"]
        );
    }

    #[test]
    fn identical_folded_names_are_ordered_by_raw_name() {
        let entries = vec![
            entry("ábc", EntryKind::File, Some(1), None),
            entry("ABC", EntryKind::File, Some(1), None),
            entry("abc", EntryKind::File, Some(1), None),
        ];
        let listing = paginate(SharePath::root(), entries, &ListOptions::default(), None);
        let names: Vec<_> = listing.entries.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, ["ABC", "abc", "ábc"]);
    }

    #[test]
    fn cursor_walks_all_pages_in_every_order() {
        for sort in [
            SortKey::Name,
            SortKey::Size,
            SortKey::Modified,
            SortKey::Kind,
        ] {
            for order in [SortOrder::Asc, SortOrder::Desc] {
                let expected = names(sort, order);
                let mut seen = Vec::new();
                let mut cursor: Option<String> = None;
                loop {
                    let options = ListOptions {
                        sort,
                        order,
                        limit: 3,
                        cursor: cursor.clone(),
                    };
                    let decoded = cursor
                        .as_deref()
                        .map(|c| Cursor::decode(c, sort, order).expect("cursor"));
                    let page = paginate(SharePath::root(), sample(), &options, decoded.as_ref());
                    assert_eq!(page.total, 7);
                    seen.extend(page.entries.into_iter().map(|e| e.name));
                    match page.next_cursor {
                        Some(next) => cursor = Some(next),
                        None => break,
                    }
                }
                assert_eq!(seen, expected, "{sort:?} {order:?}");
            }
        }
    }

    #[test]
    fn numbers_sort_by_value_across_pages() {
        let entries = || {
            (1..=25)
                .map(|n| entry(&format!("Factura {n}.pdf"), EntryKind::File, Some(1), None))
                .collect::<Vec<_>>()
        };
        let expected: Vec<_> = (1..=25).map(|n| format!("Factura {n}.pdf")).collect();
        let mut seen = Vec::new();
        let mut cursor: Option<Cursor> = None;
        loop {
            let options = ListOptions {
                limit: 4,
                ..ListOptions::default()
            };
            let page = paginate(SharePath::root(), entries(), &options, cursor.as_ref());
            seen.extend(page.entries.into_iter().map(|e| e.name));
            let Some(next) = page.next_cursor else { break };
            cursor = Some(Cursor::decode(&next, SortKey::Name, SortOrder::Asc).expect("cursor"));
        }
        assert_eq!(seen, expected);
    }

    #[test]
    fn cursor_survives_deleted_entry() {
        let options = ListOptions {
            limit: 3,
            ..ListOptions::default()
        };
        let first = paginate(SharePath::root(), sample(), &options, None);
        let raw = first.next_cursor.expect("hay más");
        let cursor = Cursor::decode(&raw, SortKey::Name, SortOrder::Asc).expect("cursor");
        // Desaparece la última entrada devuelta ("a.mkv").
        let remaining: Vec<_> = sample().into_iter().filter(|e| e.name != "a.mkv").collect();
        let next = paginate(SharePath::root(), remaining, &options, Some(&cursor));
        let names: Vec<_> = next.entries.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, ["arbol", "b.txt", "C.txt"]);
    }

    #[test]
    fn rejects_bad_cursors_and_options() {
        let options = ListOptions {
            limit: 2,
            ..ListOptions::default()
        };
        let raw = paginate(SharePath::root(), sample(), &options, None)
            .next_cursor
            .expect("cursor");
        assert!(Cursor::decode(&raw, SortKey::Size, SortOrder::Asc).is_err());
        assert!(Cursor::decode(&raw, SortKey::Name, SortOrder::Desc).is_err());
        assert!(Cursor::decode("no-es-base64!", SortKey::Name, SortOrder::Asc).is_err());
        assert!(Cursor::decode("e30", SortKey::Name, SortOrder::Asc).is_err());
        for limit in ["0", "1001", "-1", "x"] {
            assert!(ListOptions::parse(None, None, Some(limit), None).is_err());
        }
        assert!(ListOptions::parse(Some("tipo"), None, None, None).is_err());
        assert!(ListOptions::parse(None, Some("arriba"), None, None).is_err());
        let parsed =
            ListOptions::parse(Some("size"), Some("desc"), Some("1000"), Some("")).expect("válido");
        assert_eq!(
            parsed,
            ListOptions {
                sort: SortKey::Size,
                order: SortOrder::Desc,
                limit: 1000,
                cursor: None,
            }
        );
    }
}
