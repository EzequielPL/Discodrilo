//! Versiones `x.y.z` de Discodrilo. Los tags con sufijo (`-rc1`) no se anuncian.

use std::fmt;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Version {
    major: u32,
    minor: u32,
    patch: u32,
}

impl Version {
    /// Acepta `1.2.3` y `v1.2.3`; cualquier otra forma devuelve `None`.
    pub fn parse(text: &str) -> Option<Self> {
        let mut parts = text.strip_prefix('v').unwrap_or(text).split('.');
        let mut next = || {
            let part = parts.next()?;
            let canonical = part == "0" || !part.starts_with('0');
            if canonical && part.bytes().all(|b| b.is_ascii_digit()) {
                part.parse().ok()
            } else {
                None
            }
        };
        let version = Self {
            major: next()?,
            minor: next()?,
            patch: next()?,
        };
        parts.next().is_none().then_some(version)
    }
}

impl fmt::Display for Version {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}.{}.{}", self.major, self.minor, self.patch)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_plain_and_tagged_versions() {
        for text in ["1.10.0", "v1.10.0"] {
            assert_eq!(
                Version::parse(text).map(|v| v.to_string()).as_deref(),
                Some("1.10.0")
            );
        }
    }

    #[test]
    fn rejects_anything_else() {
        for text in [
            "",
            "v",
            "1",
            "1.2",
            "1.2.3.4",
            "1.2.3-rc1",
            "1.2.x",
            "1..3",
            "+1.2.3",
            "vv1.2.3",
            "01.2.3",
            " 1.2.3",
            "1.2.99999999999",
        ] {
            assert_eq!(Version::parse(text), None, "{text:?}");
        }
    }

    #[test]
    fn compares_by_number_not_by_text() {
        let v = |text| Version::parse(text).expect("versión");
        assert!(v("1.10.0") > v("1.9.9"));
        assert!(v("2.0.0") > v("1.99.99"));
        assert!(v("1.1.1") > v("1.1.0"));
    }

    #[test]
    fn the_running_version_is_valid() {
        assert!(Version::parse(env!("CARGO_PKG_VERSION")).is_some());
    }
}
