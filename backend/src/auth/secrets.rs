//! Secretos aleatorios (sesiones, CSRF, tokens MCP) y su hash SHA-256.

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;

use crate::db::random_bytes;

/// Prefijo de los tokens MCP (ADR 0023).
pub const TOKEN_PREFIX: &str = "dsc_";

/// 32 bytes aleatorios en base64url.
pub fn random_secret() -> String {
    URL_SAFE_NO_PAD.encode(random_bytes::<32>())
}

pub fn new_mcp_token() -> String {
    format!("{TOKEN_PREFIX}{}", random_secret())
}

pub fn sha256_hex(value: &str) -> String {
    let digest = Sha256::digest(value.as_bytes());
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn constant_time_eq(a: &str, b: &str) -> bool {
    a.as_bytes().ct_eq(b.as_bytes()).into()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn secrets_are_random_and_long() {
        let a = random_secret();
        assert_eq!(a.len(), 43);
        assert_ne!(a, random_secret());
        let token = new_mcp_token();
        assert!(token.starts_with("dsc_"));
        assert_eq!(token.len(), 47);
    }

    #[test]
    fn hashes_and_compares() {
        assert_eq!(
            sha256_hex("abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert!(constant_time_eq("igual", "igual"));
        assert!(!constant_time_eq("igual", "distinto"));
        assert!(!constant_time_eq("", "x"));
    }
}
