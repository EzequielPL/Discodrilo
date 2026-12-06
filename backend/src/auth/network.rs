//! IP del cliente y esquema de la petición. Las cabeceras `X-Forwarded-*` solo se
//! aceptan si la conexión viene de un proxy de `TRUSTED_PROXIES` (§4, ADR 0013).

use std::net::IpAddr;

/// IP del cliente: la del socket, o la última de `X-Forwarded-For` que no sea un
/// proxy de confianza cuando el socket es un proxy de confianza.
pub fn client_ip(peer: IpAddr, forwarded_for: Option<&str>, trusted: &[IpAddr]) -> IpAddr {
    let peer = peer.to_canonical();
    let is_trusted = |ip: &IpAddr| trusted.iter().any(|t| t.to_canonical() == *ip);
    if !is_trusted(&peer) {
        return peer;
    }
    let Some(header) = forwarded_for else {
        return peer;
    };
    for candidate in header.rsplit(',') {
        match candidate.trim().parse::<IpAddr>() {
            Ok(ip) if is_trusted(&ip.to_canonical()) => continue,
            Ok(ip) => return ip.to_canonical(),
            Err(_) => return peer,
        }
    }
    peer
}

/// La petición llegó por HTTPS a un proxy de confianza.
pub fn is_https(peer: IpAddr, forwarded_proto: Option<&str>, trusted: &[IpAddr]) -> bool {
    let peer = peer.to_canonical();
    trusted.iter().any(|t| t.to_canonical() == peer)
        && forwarded_proto
            .and_then(|v| v.split(',').next())
            .is_some_and(|proto| proto.trim().eq_ignore_ascii_case("https"))
}

/// Host público de la petición: el de `X-Forwarded-Host` si llega desde un proxy de
/// confianza (los proxies suelen reescribir `Host`), si no el de `Host`.
pub fn public_host<'a>(
    peer: IpAddr,
    forwarded_host: Option<&'a str>,
    host: Option<&'a str>,
    trusted: &[IpAddr],
) -> Option<&'a str> {
    let peer = peer.to_canonical();
    let from_proxy = trusted.iter().any(|t| t.to_canonical() == peer);
    match forwarded_host.and_then(|v| v.split(',').next()) {
        Some(forwarded) if from_proxy => Some(forwarded.trim()),
        _ => host,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ip(s: &str) -> IpAddr {
        s.parse().expect("ip")
    }

    #[test]
    fn untrusted_peer_ignores_headers() {
        let peer = ip("203.0.113.5");
        assert_eq!(client_ip(peer, Some("1.2.3.4"), &[]), peer);
        assert_eq!(client_ip(peer, Some("1.2.3.4"), &[ip("10.0.0.1")]), peer);
        assert!(!is_https(peer, Some("https"), &[ip("10.0.0.1")]));
    }

    #[test]
    fn trusted_proxy_forwards_client() {
        let proxy = ip("10.0.0.1");
        let trusted = [proxy, ip("10.0.0.2")];
        assert_eq!(client_ip(proxy, Some("1.2.3.4"), &trusted), ip("1.2.3.4"));
        // Cadena de proxies: se ignoran los de confianza desde la derecha.
        assert_eq!(
            client_ip(proxy, Some("9.9.9.9, 1.2.3.4, 10.0.0.2"), &trusted),
            ip("1.2.3.4")
        );
        assert_eq!(client_ip(proxy, None, &trusted), proxy);
        assert_eq!(client_ip(proxy, Some("basura"), &trusted), proxy);
        assert!(is_https(proxy, Some("https"), &trusted));
        assert!(!is_https(proxy, Some("http"), &trusted));
        assert!(!is_https(proxy, None, &trusted));
    }

    #[test]
    fn forwarded_host_only_from_trusted_proxy() {
        let proxy = ip("10.0.0.1");
        let host = Some("127.0.0.1:8080");
        let fwd = Some("archivos.casa, otro");
        assert_eq!(
            public_host(proxy, fwd, host, &[proxy]),
            Some("archivos.casa")
        );
        assert_eq!(public_host(proxy, None, host, &[proxy]), host);
        assert_eq!(public_host(ip("203.0.113.5"), fwd, host, &[proxy]), host);
    }

    #[test]
    fn ipv4_mapped_addresses_are_canonical() {
        let mapped = ip("::ffff:10.0.0.1");
        assert_eq!(client_ip(mapped, None, &[]), ip("10.0.0.1"));
        assert!(is_https(mapped, Some("https"), &[ip("10.0.0.1")]));
    }
}
