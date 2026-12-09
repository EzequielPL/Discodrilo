//! Fase 5: visor (RF-9, ADR 0027 §1–4). Tipos por extensión, límite de texto,
//! cabeceras de seguridad, `Range`/`ETag`/`If-Range` como la descarga y las mismas
//! reglas de acceso y de ruta (ADR 0014, 0024).

mod common;

use axum::http::{Method, StatusCode};
use common::{share_url, ReadFixture, Req, Resp, Session};

const CSP: &str = "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox";
const TEXT: &str = "text/plain; charset=utf-8";
const MIB: usize = 1_048_576;

async fn preview_as(fx: &ReadFixture, session: &Session, path: &str) -> Resp {
    fx.app
        .send(Req::get(&fx.url("preview", path)).session(session))
        .await
}

async fn preview(fx: &ReadFixture, path: &str, headers: &[(&str, &str)]) -> Resp {
    let mut req = Req::get(&fx.url("preview", path)).session(&fx.viewer);
    for (name, value) in headers {
        req = req.header(name, value);
    }
    fx.app.send(req).await
}

/// Cabeceras del ADR 0027 §3, con su valor exacto.
fn assert_security_headers(resp: &Resp) {
    assert_eq!(resp.header("x-content-type-options"), Some("nosniff"));
    assert_eq!(resp.header("content-security-policy"), Some(CSP));
    assert_eq!(resp.header("cache-control"), Some("private, no-cache"));
    assert_eq!(
        resp.header("cross-origin-resource-policy"),
        Some("same-origin")
    );
    assert_eq!(resp.header("referrer-policy"), Some("no-referrer"));
    let disposition = resp.header("content-disposition").expect("disposition");
    assert!(disposition.starts_with("inline; "), "{disposition}");
    assert!(disposition.contains("filename*=UTF-8''"), "{disposition}");
    // Una sola vez cada una.
    for name in [
        "x-content-type-options",
        "content-security-policy",
        "cache-control",
        "content-disposition",
    ] {
        assert_eq!(resp.headers.get_all(name).iter().count(), 1, "{name}");
    }
}

#[tokio::test]
async fn each_family_with_its_content_type() {
    let fx = ReadFixture::new().await;
    let cases: &[(&str, &[u8], &str)] = &[
        ("fotos/a.png", b"\x89PNG\r\n\x1a\nfalso", "image/png"),
        ("fotos/b.jpeg", b"jpeg", "image/jpeg"),
        ("fotos/c.webp", b"webp", "image/webp"),
        ("fotos/d.avif", b"avif", "image/avif"),
        ("fotos/e.ico", b"ico", "image/x-icon"),
        (
            "fotos/dibujo.svg",
            b"<svg xmlns=\"http://www.w3.org/2000/svg\"><script>alert(1)</script></svg>",
            "image/svg+xml",
        ),
        ("docs/informe.pdf", b"%PDF-1.7 falso", "application/pdf"),
        ("docs/notas.txt", "texto con acentos: ñ".as_bytes(), TEXT),
        ("src/main.rs", b"fn main() {}", TEXT),
        ("src/app.tsx", b"export {}", TEXT),
        // HTML y XML se sirven como texto plano: nunca se interpretan.
        ("web/index.html", b"<script>alert(1)</script>", TEXT),
        ("web/datos.xml", b"<a/>", TEXT),
        // Extensión en mayúsculas.
        ("fotos/GRANDE.JPG", b"jpg", "image/jpeg"),
        ("docs/LEEME.Md", b"# hola", TEXT),
        ("docs/Informe.PDF", b"%PDF", "application/pdf"),
    ];
    for (path, bytes, content_type) in cases {
        fx.put("peliculas", path, bytes);
        let resp = preview(&fx, path, &[]).await;
        assert_eq!(resp.status, StatusCode::OK, "{path}: {}", resp.text());
        assert_eq!(&resp.body[..], *bytes, "{path}");
        assert_eq!(resp.header("content-type"), Some(*content_type), "{path}");
        assert_eq!(
            resp.header("content-length"),
            Some(bytes.len().to_string().as_str()),
            "{path}"
        );
        assert_eq!(resp.header("accept-ranges"), Some("bytes"), "{path}");
        assert_security_headers(&resp);
    }
}

#[tokio::test]
async fn exact_security_headers_and_inline_name() {
    let fx = ReadFixture::new().await;
    // Windows no admite `"` en un nombre; las comillas están en las unitarias.
    fx.put("peliculas", "docs/canción 1.txt", b"letra");
    let resp = preview(&fx, "docs/canción 1.txt", &[]).await;
    assert_eq!(resp.status, StatusCode::OK);
    assert_security_headers(&resp);
    assert_eq!(
        resp.header("content-disposition"),
        Some("inline; filename=\"canci_n 1.txt\"; filename*=UTF-8''canci%C3%B3n%201.txt")
    );
    let etag = resp.header("etag").expect("etag");
    assert!(etag.starts_with('"') && etag.ends_with('"'), "{etag}");
    assert!(resp
        .header("last-modified")
        .expect("last-modified")
        .ends_with(" GMT"));
}

#[tokio::test]
async fn unsupported_types_are_415() {
    let fx = ReadFixture::new().await;
    let mut paths = vec![
        "sin-extension",
        "Dockerfile",
        "programa.exe",
        "video.mp4",
        "cancion.mp3",
        "foto.png.exe",
    ];
    // Windows quita el punto final del nombre al crearlo.
    if cfg!(unix) {
        paths.push("punto.");
    }
    for path in paths {
        fx.put("peliculas", path, b"datos");
        let resp = preview(&fx, path, &[]).await;
        fx.app.assert_error(
            &resp,
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "UNSUPPORTED_FILE_TYPE",
        );
        assert_eq!(resp.header("x-content-type-options"), Some("nosniff"));
        assert_eq!(resp.header("content-type"), Some("application/json"));
        // La descarga del mismo archivo sigue funcionando.
        let resp = fx
            .app
            .send(Req::get(&fx.url("download", path)).session(&fx.viewer))
            .await;
        assert_eq!(resp.status, StatusCode::OK, "{path}");
    }
    // Si no existe, 404 antes que 415.
    let resp = preview(&fx, "nada.exe", &[]).await;
    fx.app
        .assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
}

#[tokio::test]
async fn text_is_limited_to_one_mib() {
    let fx = ReadFixture::new().await;
    fx.put("peliculas", "exacto.log", &vec![b'a'; MIB]);
    fx.put("peliculas", "grande.json", &vec![b'a'; MIB + 1]);
    fx.put("peliculas", "grande.png", &vec![0u8; 2 * MIB]);
    fx.put("peliculas", "grande.pdf", &vec![0u8; 2 * MIB]);

    let resp = preview(&fx, "exacto.log", &[]).await;
    assert_eq!(resp.status, StatusCode::OK);
    assert_eq!(resp.body.len(), MIB);
    assert_eq!(resp.header("content-length"), Some("1048576"));

    // De más: 413 también con un rango pequeño o con HEAD.
    let resp = preview(&fx, "grande.json", &[]).await;
    fx.app
        .assert_error(&resp, StatusCode::PAYLOAD_TOO_LARGE, "PAYLOAD_TOO_LARGE");
    assert_eq!(resp.header("x-content-type-options"), Some("nosniff"));
    let resp = preview(&fx, "grande.json", &[("range", "bytes=0-9")]).await;
    assert_eq!(resp.status, StatusCode::PAYLOAD_TOO_LARGE);
    let resp = fx
        .app
        .send(Req::new(Method::HEAD, &fx.url("preview", "grande.json")).session(&fx.viewer))
        .await;
    assert_eq!(resp.status, StatusCode::PAYLOAD_TOO_LARGE);

    // Imágenes y PDF no tienen límite.
    for path in ["grande.png", "grande.pdf"] {
        let resp = preview(&fx, path, &[]).await;
        assert_eq!(resp.status, StatusCode::OK, "{path}");
        assert_eq!(resp.body.len(), 2 * MIB, "{path}");
    }
}

#[tokio::test]
async fn range_and_if_range_like_the_download() {
    let fx = ReadFixture::new().await;
    let content = b"0123456789abcdefghij";
    fx.put("peliculas", "doc.pdf", content);
    for (range, body, content_range) in [
        ("bytes=0-4", &content[0..5], "bytes 0-4/20"),
        ("bytes=15-", &content[15..], "bytes 15-19/20"),
        ("bytes=-3", &content[17..], "bytes 17-19/20"),
    ] {
        let resp = preview(&fx, "doc.pdf", &[("range", range)]).await;
        assert_eq!(resp.status, StatusCode::PARTIAL_CONTENT, "{range}");
        assert_eq!(&resp.body[..], body, "{range}");
        assert_eq!(resp.header("content-range"), Some(content_range));
        assert_eq!(resp.header("content-type"), Some("application/pdf"));
        assert_security_headers(&resp);
    }
    // Fuera del archivo: 416 con el tamaño.
    let resp = preview(&fx, "doc.pdf", &[("range", "bytes=20-")]).await;
    fx.app.assert_error(
        &resp,
        StatusCode::RANGE_NOT_SATISFIABLE,
        "RANGE_NOT_SATISFIABLE",
    );
    assert_eq!(resp.header("content-range"), Some("bytes */20"));
    assert_eq!(resp.header("x-content-type-options"), Some("nosniff"));
    // Varios rangos: 200 completo.
    let resp = preview(&fx, "doc.pdf", &[("range", "bytes=0-1,5-6")]).await;
    assert_eq!(resp.status, StatusCode::OK);
    assert_eq!(&resp.body[..], content);

    // `If-Range` con ETag o fecha exactos: 206; si no coincide, 200 completo.
    let first = preview(&fx, "doc.pdf", &[]).await;
    let etag = first.header("etag").expect("etag").to_owned();
    let date = first.header("last-modified").expect("fecha").to_owned();
    // El ETag es el mismo que el de la descarga.
    let download = fx
        .app
        .send(Req::get(&fx.url("download", "doc.pdf")).session(&fx.viewer))
        .await;
    assert_eq!(download.header("etag"), Some(etag.as_str()));
    for validator in [etag.as_str(), date.as_str()] {
        let resp = preview(
            &fx,
            "doc.pdf",
            &[("range", "bytes=0-1"), ("if-range", validator)],
        )
        .await;
        assert_eq!(resp.status, StatusCode::PARTIAL_CONTENT, "{validator}");
        assert_eq!(&resp.body[..], b"01");
    }
    let weak = format!("W/{etag}");
    for validator in ["\"otro\"", weak.as_str()] {
        let resp = preview(
            &fx,
            "doc.pdf",
            &[("range", "bytes=0-1"), ("if-range", validator)],
        )
        .await;
        assert_eq!(resp.status, StatusCode::OK, "{validator}");
        assert_eq!(&resp.body[..], content);
    }
    fx.put("peliculas", "doc.pdf", b"contenido distinto y mas largo");
    let resp = preview(
        &fx,
        "doc.pdf",
        &[("range", "bytes=0-1"), ("if-range", &etag)],
    )
    .await;
    assert_eq!(resp.status, StatusCode::OK);
}

#[tokio::test]
async fn head_has_the_same_headers_without_body() {
    let fx = ReadFixture::new().await;
    fx.put("peliculas", "a.svg", b"<svg/>");
    let head = |range: Option<&str>| {
        let mut req = Req::new(Method::HEAD, &fx.url("preview", "a.svg")).session(&fx.viewer);
        if let Some(range) = range {
            req = req.header("range", range);
        }
        fx.app.send(req)
    };
    let resp = head(None).await;
    assert_eq!(resp.status, StatusCode::OK);
    assert!(resp.body.is_empty());
    assert_eq!(resp.header("content-length"), Some("6"));
    assert_eq!(resp.header("content-type"), Some("image/svg+xml"));
    assert_security_headers(&resp);
    let resp = head(Some("bytes=0-1")).await;
    assert_eq!(resp.status, StatusCode::PARTIAL_CONTENT);
    assert!(resp.body.is_empty());
    assert_eq!(resp.header("content-length"), Some("2"));
    assert_security_headers(&resp);
    // Tipo no admitido por HEAD: 415.
    fx.put("peliculas", "a.exe", b"x");
    let resp = fx
        .app
        .send(Req::new(Method::HEAD, &fx.url("preview", "a.exe")).session(&fx.viewer))
        .await;
    assert_eq!(resp.status, StatusCode::UNSUPPORTED_MEDIA_TYPE);
}

#[tokio::test]
async fn permissions_follow_adr_0014() {
    let fx = ReadFixture::new().await;
    fx.put("peliculas", "a.txt", b"hola");
    fx.put("archivos", "b.txt", b"hola");
    let app = &fx.app;

    // Sin sesión: 401.
    let resp = app.send(Req::get(&fx.url("preview", "a.txt"))).await;
    app.assert_error(&resp, StatusCode::UNAUTHORIZED, "UNAUTHENTICATED");
    // Sin acceso al share: 403, exista o no el archivo y sea cual sea su tipo.
    for path in ["a.txt", "nada.txt", "a.exe"] {
        let resp = preview_as(&fx, &fx.outsider, path).await;
        app.assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");
    }
    // `ver` en otro share: 403.
    let resp = app
        .send(Req::get(&share_url(&fx.archivos, "preview", "b.txt")).session(&fx.viewer))
        .await;
    app.assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");
    // Share inexistente: 404.
    let resp = app
        .send(Req::get(&share_url("no-existe", "preview", "a.txt")).session(&fx.admin))
        .await;
    app.assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
    // `ver` y admin: correcto.
    for session in [&fx.viewer, &fx.admin] {
        let resp = preview_as(&fx, session, "a.txt").await;
        assert_eq!(resp.status, StatusCode::OK);
        assert_eq!(&resp.body[..], b"hola");
    }
    let resp = app
        .send(Req::get(&share_url(&fx.archivos, "preview", "b.txt")).session(&fx.admin))
        .await;
    assert_eq!(resp.status, StatusCode::OK);
}

#[tokio::test]
async fn read_only_share_can_still_be_viewed() {
    let mut fx = ReadFixture::new().await;
    fx.put("peliculas", "a.md", b"# ro");
    fx.app.mark_read_only(&fx.peliculas.clone());
    for session in [&fx.viewer, &fx.admin] {
        let resp = preview_as(&fx, session, "a.md").await;
        assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
        assert_eq!(&resp.body[..], b"# ro");
    }
}

#[tokio::test]
async fn paths_hidden_entries_and_folders() {
    let fx = ReadFixture::new().await;
    fx.put("peliculas", "docs/a.txt", b"x");
    fx.put("peliculas", "docs/.secreto.txt", b"x");
    fx.put("peliculas", ".discodrilo/trash/t.txt", b"x");
    fx.mkdir("peliculas", "carpeta.txt");
    let app = &fx.app;
    for raw in [
        "../archivos/b.txt",
        "docs/../../x.txt",
        "/etc/passwd.txt",
        "docs//a.txt",
        "a\0b.txt",
    ] {
        let resp = preview_as(&fx, &fx.admin, raw).await;
        app.assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
    }
    let resp = app
        .send(
            Req::get(&format!(
                "/api/v1/shares/{}/preview?path=%2e%2e/archivos/b.txt",
                fx.peliculas
            ))
            .session(&fx.admin),
        )
        .await;
    app.assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
    // Ocultos por ruta directa: 404 (ADR 0024 §4).
    for raw in [
        "docs/.secreto.txt",
        ".discodrilo/trash/t.txt",
        ".oculto.txt",
    ] {
        let resp = preview_as(&fx, &fx.admin, raw).await;
        app.assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
    }
    // Carpetas (aunque el nombre tenga extensión admitida) y la raíz: 400 como la
    // descarga.
    for raw in ["carpeta.txt", "docs", ""] {
        let resp = preview_as(&fx, &fx.admin, raw).await;
        app.assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
        assert_eq!(resp.json()["error"]["message"], "Es una carpeta.");
    }
}

#[cfg(unix)]
#[tokio::test]
async fn backslash_in_an_existing_name_is_previewed() {
    let fx = ReadFixture::new().await;
    fx.put("peliculas", r"docs/a\b.txt", b"barra");
    let resp = preview(&fx, r"docs/a\b.txt", &[]).await;
    assert_eq!(resp.status, StatusCode::OK);
    assert_eq!(&resp.body[..], b"barra");
    assert_eq!(resp.header("content-type"), Some(TEXT));
}

// --- Symlinks (solo Linux, ADR 0024 §2 y §13) --------------------------------------

#[cfg(target_os = "linux")]
mod symlinks {
    use super::*;
    use std::os::unix::fs::symlink;

    #[tokio::test]
    async fn symlinks_like_the_download() {
        let fx = ReadFixture::new().await;
        let outside = tempfile::tempdir().expect("fuera");
        std::fs::write(outside.path().join("secreto.txt"), b"secreto").expect("archivo");
        let base = fx.mkdir("peliculas", "docs");
        fx.put("peliculas", "docs/real.txt", b"real");
        fx.put("peliculas", ".discodrilo/trash/t.txt", b"oculto");
        symlink("real.txt", base.join("interno.md")).expect("symlink");
        symlink(outside.path().join("secreto.txt"), base.join("externo.txt")).expect("symlink");
        symlink(outside.path().join("secreto.txt"), base.join("externo")).expect("symlink");
        symlink(outside.path(), base.join("dirext")).expect("symlink");
        symlink("bucle.txt", base.join("bucle.txt")).expect("symlink");
        symlink("no-existe.txt", base.join("roto.txt")).expect("symlink");
        symlink("../.discodrilo/trash/t.txt", base.join("oculto.txt")).expect("symlink");

        // Interno: se ve como su destino, con el tipo del nombre del enlace.
        let resp = preview(&fx, "docs/interno.md", &[]).await;
        assert_eq!(resp.status, StatusCode::OK);
        assert_eq!(&resp.body[..], b"real");
        assert_eq!(resp.header("content-type"), Some(TEXT));
        // Externo o en bucle: 403 (también sin extensión: no 415); roto u oculto: 404.
        for (name, status, code) in [
            ("externo.txt", StatusCode::FORBIDDEN, "FORBIDDEN"),
            ("externo", StatusCode::FORBIDDEN, "FORBIDDEN"),
            ("dirext/secreto.txt", StatusCode::FORBIDDEN, "FORBIDDEN"),
            ("bucle.txt", StatusCode::FORBIDDEN, "FORBIDDEN"),
            ("roto.txt", StatusCode::NOT_FOUND, "NOT_FOUND"),
            ("oculto.txt", StatusCode::NOT_FOUND, "NOT_FOUND"),
        ] {
            let path = format!("docs/{name}");
            let resp = preview(&fx, &path, &[]).await;
            let download = fx
                .app
                .send(Req::get(&fx.url("download", &path)).session(&fx.viewer))
                .await;
            assert_eq!(
                download.status, resp.status,
                "{name}: igual que la descarga"
            );
            fx.app.assert_error(&resp, status, code);
            assert!(!resp.text().contains("secreto"), "{name}");
        }
    }
}
