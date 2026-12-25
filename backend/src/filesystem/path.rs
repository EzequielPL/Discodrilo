//! Ruta relativa a un share ya validada (skill `discodrilo-rutas-seguras`).
//!
//! Llega separada por `/` y la raíz es `""`. Se rechazan rutas absolutas, `..`,
//! componentes vacíos o `.`, NUL y cualquier componente que empiece por `.`
//! (incluido `.discodrilo`). `\` es un carácter válido de un nombre existente
//! (ADR 0016). Tampoco se aceptan, en la raíz, los elementos del sistema de Windows
//! que aparecen al compartir un disco entero.

use std::fmt;
use std::path::PathBuf;

use crate::error::{AppError, ErrorCode};

/// Longitud máxima de un componente en bytes (límite habitual de los sistemas de
/// archivos).
pub const MAX_COMPONENT_BYTES: usize = 255;
/// Longitud máxima de una ruta completa en bytes.
pub const MAX_PATH_BYTES: usize = 4096;

/// Lo que Windows guarda en la raíz de un disco. Solo nombres inequívocos: nada que
/// una persona pueda haber creado («Recovery», «Windows»…).
const SYSTEM_ROOT_NAMES: [&str; 13] = [
    "$RECYCLE.BIN",
    "System Volume Information",
    "$WinREAgent",
    "$SysReset",
    "$Windows.~BT",
    "$Windows.~WS",
    "Config.Msi",
    "msdownld.tmp",
    "pagefile.sys",
    "hiberfil.sys",
    "swapfile.sys",
    "DumpStack.log",
    "DumpStack.log.tmp",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PathError {
    /// Formato inválido (absoluta, `..`, vacíos, NUL, demasiado larga).
    Invalid,
    /// Algún componente está oculto: se responde como inexistente (ADR 0024).
    Hidden,
    /// Elemento del sistema de Windows: se responde como inexistente.
    System,
    /// Nombre nuevo no válido (ADR 0025).
    InvalidName,
    /// Nombre nuevo que, en la raíz, usa el sistema de Windows.
    SystemName,
}

impl From<PathError> for AppError {
    fn from(error: PathError) -> Self {
        match error {
            PathError::Invalid => AppError::invalid("Ruta no válida."),
            PathError::InvalidName => AppError::invalid(
                "Nombre no válido: no puede estar vacío, empezar por «.» ni contener «/» o «\\».",
            ),
            PathError::SystemName => AppError::invalid(
                "Nombre no válido: en la raíz de un disco, Windows lo usa para el sistema.",
            ),
            PathError::Hidden | PathError::System => {
                AppError::new(ErrorCode::NotFound, "No existe.")
            }
        }
    }
}

/// Ruta validada, relativa a la raíz de un share.
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord, Default)]
pub struct SharePath {
    components: Vec<String>,
}

impl SharePath {
    pub fn root() -> Self {
        Self::default()
    }

    /// Valida una ruta recibida de un cliente.
    pub fn parse(raw: &str) -> Result<Self, PathError> {
        if raw.is_empty() {
            return Ok(Self::root());
        }
        if raw.len() > MAX_PATH_BYTES || raw.starts_with('/') || raw.contains('\0') {
            return Err(PathError::Invalid);
        }
        let mut components = Vec::new();
        let mut hidden = false;
        for component in raw.split('/') {
            if component.is_empty()
                || component == "."
                || component == ".."
                || component.len() > MAX_COMPONENT_BYTES
            {
                return Err(PathError::Invalid);
            }
            if is_hidden_name(component) {
                hidden = true;
            }
            components.push(component.to_owned());
        }
        if hidden {
            return Err(PathError::Hidden);
        }
        if is_system_entry(true, &components[0]) {
            return Err(PathError::System);
        }
        Ok(Self { components })
    }

    pub fn is_root(&self) -> bool {
        self.components.is_empty()
    }

    /// Último componente; `None` en la raíz.
    pub fn name(&self) -> Option<&str> {
        self.components.last().map(String::as_str)
    }

    pub fn components(&self) -> &[String] {
        &self.components
    }

    pub fn parent(&self) -> Option<Self> {
        let (_, parent) = self.components.split_last()?;
        Some(Self {
            components: parent.to_vec(),
        })
    }

    /// Hijo con un nombre leído del disco. No se aceptan los nombres ocultos ni, en
    /// la raíz, los del sistema de Windows.
    pub fn child(&self, name: &str) -> Result<Self, PathError> {
        if name.is_empty() || name == "." || name == ".." || name.contains(['/', '\0']) {
            return Err(PathError::Invalid);
        }
        if is_hidden_name(name) {
            return Err(PathError::Hidden);
        }
        if is_system_entry(self.is_root(), name) {
            return Err(PathError::System);
        }
        let mut components = self.components.clone();
        components.push(name.to_owned());
        Ok(Self { components })
    }

    /// Ruta relativa para `cap-std` (`.` en la raíz).
    pub(crate) fn to_relative(&self) -> PathBuf {
        if self.is_root() {
            return PathBuf::from(".");
        }
        self.components.iter().collect()
    }
}

impl fmt::Display for SharePath {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.components.join("/"))
    }
}

/// Valida un nombre nuevo (crear, renombrar; ADR 0025): no vacío ni solo espacios,
/// sin `/`, `\` ni NUL, sin `.` inicial y como máximo 255 bytes. No se altera.
pub fn validate_new_name(name: &str) -> Result<(), PathError> {
    if name.trim().is_empty()
        || name.len() > MAX_COMPONENT_BYTES
        || name.contains(['/', '\\', '\0'])
        || is_hidden_name(name)
    {
        return Err(PathError::InvalidName);
    }
    Ok(())
}

/// Nombre oculto: empieza por `.` (RF-4; incluye `.discodrilo`).
pub fn is_hidden_name(name: &str) -> bool {
    name.starts_with('.')
}

/// ¿`name` es un elemento del sistema de Windows? Solo lo es en la raíz de un share
/// (o como share): en una subcarpeta es un nombre normal. `in_root` debe referirse a
/// la carpeta real, porque a la raíz también se llega por un symlink interno.
pub(super) fn is_system_entry(in_root: bool, name: &str) -> bool {
    in_root
        && SYSTEM_ROOT_NAMES
            .iter()
            .any(|system| system.eq_ignore_ascii_case(name))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_root_and_normal_paths() {
        assert!(SharePath::parse("").expect("raíz").is_root());
        let path = SharePath::parse("Películas/2024/a b.mkv").expect("válida");
        assert_eq!(path.to_string(), "Películas/2024/a b.mkv");
        assert_eq!(path.name(), Some("a b.mkv"));
        assert_eq!(
            path.parent().map(|p| p.to_string()).as_deref(),
            Some("Películas/2024")
        );
    }

    #[test]
    fn backslash_is_part_of_a_name() {
        let path = SharePath::parse(r"carpeta/a\b.txt").expect("válida");
        assert_eq!(path.components().len(), 2);
        assert_eq!(path.name(), Some(r"a\b.txt"));
    }

    #[test]
    fn rejects_malformed_paths() {
        for raw in [
            "/etc/passwd",
            "..",
            "a/../b",
            "a/./b",
            "./a",
            "a//b",
            "a/",
            "a\0b",
            "%2e%2e/x/..",
        ] {
            assert_eq!(SharePath::parse(raw), Err(PathError::Invalid), "{raw:?}");
        }
        assert_eq!(
            SharePath::parse(&"x".repeat(MAX_COMPONENT_BYTES + 1)),
            Err(PathError::Invalid)
        );
    }

    #[test]
    fn percent_encoding_is_not_decoded_here() {
        // Axum ya decodifica la query; un `%2e%2e` literal es un nombre normal.
        assert!(SharePath::parse("%2e%2e").is_ok());
    }

    #[test]
    fn hidden_components_are_not_found() {
        for raw in [".discodrilo", ".discodrilo/trash", "a/.oculto/b", ".env"] {
            assert_eq!(SharePath::parse(raw), Err(PathError::Hidden), "{raw:?}");
        }
    }

    #[test]
    fn windows_system_entries_are_reserved_only_in_the_root() {
        for name in SYSTEM_ROOT_NAMES {
            for name in [name.to_owned(), name.to_lowercase(), name.to_uppercase()] {
                assert_eq!(SharePath::parse(&name), Err(PathError::System), "{name}");
                assert_eq!(
                    SharePath::parse(&format!("{name}/x")),
                    Err(PathError::System),
                    "{name}"
                );
                assert_eq!(SharePath::root().child(&name), Err(PathError::System));
                let below = SharePath::parse(&format!("copia/{name}")).expect("subcarpeta");
                assert_eq!(below.parent().expect("padre").child(&name), Ok(below));
            }
        }
        for name in [
            "Recovery",
            "Windows",
            "Program Files",
            "pagefile.sys (1)",
            "RECYCLE.BIN",
        ] {
            assert!(SharePath::parse(name).is_ok(), "{name}");
        }
    }

    #[test]
    fn new_names_follow_adr_0025() {
        for ok in [
            "Fotos",
            "a b.txt",
            " con espacio ",
            "año 2024",
            "x".repeat(255).as_str(),
        ] {
            assert_eq!(validate_new_name(ok), Ok(()), "{ok:?}");
        }
        for bad in [
            "",
            "   ",
            ".oculto",
            "..",
            "a/b",
            "a\\b",
            "a\0b",
            "x".repeat(256).as_str(),
        ] {
            assert_eq!(
                validate_new_name(bad),
                Err(PathError::InvalidName),
                "{bad:?}"
            );
        }
    }

    #[test]
    fn children_are_validated() {
        let root = SharePath::root();
        assert_eq!(root.child("a").expect("hijo").to_string(), "a");
        assert_eq!(root.child(".x"), Err(PathError::Hidden));
        assert_eq!(root.child("a/b"), Err(PathError::Invalid));
        assert_eq!(root.child(".."), Err(PathError::Invalid));
    }
}
