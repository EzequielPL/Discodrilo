//! Configuración por variables de entorno (REQUIREMENTS §4).

use std::net::IpAddr;
use std::path::PathBuf;

use thiserror::Error;

use crate::updates::github::RELEASES_URL;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Config {
    pub puid: u32,
    pub pgid: u32,
    pub umask: u32,
    pub port: u16,
    pub tz: String,
    pub trusted_proxies: Vec<IpAddr>,
    /// Raíz de las carpetas compartidas. `DISCODRILO_SHARES_DIR` solo para desarrollo (ADR 0017).
    pub shares_dir: PathBuf,
    /// Directorio de la base de datos SQLite. `DISCODRILO_DATA_DIR` solo para desarrollo.
    pub data_dir: PathBuf,
    /// Dónde se consulta la última versión. `DISCODRILO_RELEASES_URL` solo para las
    /// pruebas, que no contactan con GitHub (ADR 0031).
    pub releases_url: String,
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum ConfigError {
    #[error("valor inválido en {name}: {value:?}")]
    Invalid { name: &'static str, value: String },
}

impl Config {
    pub fn from_env() -> Result<Self, ConfigError> {
        Self::from_lookup(|name| std::env::var(name).ok())
    }

    pub fn from_lookup(lookup: impl Fn(&str) -> Option<String>) -> Result<Self, ConfigError> {
        let get = |name: &'static str| lookup(name).filter(|v| !v.trim().is_empty());
        let invalid = |name: &'static str, value: &str| ConfigError::Invalid {
            name,
            value: value.to_owned(),
        };

        let parse_u32 = |name: &'static str, default: u32| match get(name) {
            None => Ok(default),
            Some(v) => v.trim().parse().map_err(|_| invalid(name, &v)),
        };

        let umask = match get("UMASK") {
            None => 0o002,
            Some(v) => u32::from_str_radix(v.trim(), 8)
                .ok()
                .filter(|m| *m <= 0o777)
                .ok_or_else(|| invalid("UMASK", &v))?,
        };

        let port = match get("PORT") {
            None => 8080,
            Some(v) => v
                .trim()
                .parse::<u16>()
                .ok()
                .filter(|p| *p != 0)
                .ok_or_else(|| invalid("PORT", &v))?,
        };

        let trusted_proxies = match get("TRUSTED_PROXIES") {
            None => Vec::new(),
            Some(v) => v
                .split(',')
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| s.parse().map_err(|_| invalid("TRUSTED_PROXIES", s)))
                .collect::<Result<_, _>>()?,
        };

        Ok(Self {
            puid: parse_u32("PUID", 1000)?,
            pgid: parse_u32("PGID", 1000)?,
            umask,
            port,
            tz: get("TZ").unwrap_or_else(|| "UTC".to_owned()),
            trusted_proxies,
            shares_dir: get("DISCODRILO_SHARES_DIR")
                .map_or_else(|| "/shares".into(), PathBuf::from),
            data_dir: get("DISCODRILO_DATA_DIR").map_or_else(|| "/data".into(), PathBuf::from),
            releases_url: get("DISCODRILO_RELEASES_URL").unwrap_or_else(|| RELEASES_URL.to_owned()),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn config(vars: &[(&str, &str)]) -> Result<Config, ConfigError> {
        let map: HashMap<String, String> = vars
            .iter()
            .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
            .collect();
        Config::from_lookup(|name| map.get(name).cloned())
    }

    #[test]
    fn defaults_match_requirements() {
        let c = config(&[]).expect("config por defecto");
        assert_eq!((c.puid, c.pgid, c.umask, c.port), (1000, 1000, 0o002, 8080));
        assert_eq!(c.tz, "UTC");
        assert!(c.trusted_proxies.is_empty());
        assert_eq!(c.shares_dir, PathBuf::from("/shares"));
        assert_eq!(c.data_dir, PathBuf::from("/data"));
        assert_eq!(c.releases_url, RELEASES_URL);
    }

    #[test]
    fn development_dirs_can_be_overridden() {
        let c = config(&[
            ("DISCODRILO_SHARES_DIR", "./dev-data/shares"),
            ("DISCODRILO_DATA_DIR", "./dev-data/data"),
        ])
        .expect("config válida");
        assert_eq!(c.shares_dir, PathBuf::from("./dev-data/shares"));
        assert_eq!(c.data_dir, PathBuf::from("./dev-data/data"));
    }

    #[test]
    fn parses_values() {
        let c = config(&[
            ("PUID", "1001"),
            ("UMASK", "022"),
            ("PORT", "9000"),
            ("TRUSTED_PROXIES", "10.0.0.1, ::1"),
        ])
        .expect("config válida");
        assert_eq!((c.puid, c.umask, c.port), (1001, 0o022, 9000));
        assert_eq!(c.trusted_proxies.len(), 2);
    }

    #[test]
    fn rejects_invalid_values() {
        for (name, value) in [
            ("PUID", "abc"),
            ("UMASK", "9"),
            ("UMASK", "1000"),
            ("PORT", "0"),
            ("TRUSTED_PROXIES", "no-ip"),
        ] {
            assert!(config(&[(name, value)]).is_err(), "{name}={value}");
        }
    }
}
