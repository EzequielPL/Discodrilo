//! Fase 2: descarga directa con `Range` (RF-6, ADR 0024 §5) y ZIP en dos pasos
//! (ADR 0019, 0021, 0024 §3).

mod common;

use std::io::{Cursor, Read};

use axum::http::{Method, StatusCode};
use common::{ReadFixture, Req, Resp, Session, USER_PASSWORD, VIEWER};
use serde_json::{json, Value};
use zip::ZipArchive;

const CONTENT: &[u8] = b"0123456789abcdefghij";

async fn download(fx: &ReadFixture, path: &str, headers: &[(&str, &str)]) -> Resp {
    let mut req = Req::get(&fx.url("download", path)).session(&fx.viewer);
    for (name, value) in headers {
        req = req.header(name, value);
    }
    fx.app.send(req).await
}

#[tokio::test]
async fn full_download_headers() {
    let fx = ReadFixture::new().await;
    fx.put("peliculas", "docs/vídeo final.mp4", CONTENT);
    let resp = download(&fx, "docs/vídeo final.mp4", &[]).await;
    assert_eq!(resp.status, StatusCode::OK);
    assert_eq!(&resp.body[..], CONTENT);
    assert_eq!(resp.header("content-type"), Some("video/mp4"));
    assert_eq!(resp.header("content-length"), Some("20"));
    assert_eq!(resp.header("accept-ranges"), Some("bytes"));
    assert_eq!(resp.header("x-content-type-options"), Some("nosniff"));
    assert_eq!(resp.header("cache-control"), Some("no-store"));
    assert_eq!(
        resp.header("content-disposition"),
        Some("attachment; filename=\"v_deo final.mp4\"; filename*=UTF-8''v%C3%ADdeo%20final.mp4")
    );
    let etag = resp.header("etag").expect("etag");
    assert!(
        etag.starts_with('"') && etag.ends_with('"'),
        "ETag fuerte: {etag}"
    );
    let last_modified = resp.header("last-modified").expect("last-modified");
    assert!(last_modified.ends_with(" GMT"), "{last_modified}");

    // Tipo desconocido.
    fx.put("peliculas", "datos.zzzz", b"x");
    let resp = download(&fx, "datos.zzzz", &[]).await;
    assert_eq!(
        resp.header("content-type"),
        Some("application/octet-stream")
    );

    // Archivo vacío.
    fx.put("peliculas", "vacio.txt", b"");
    let resp = download(&fx, "vacio.txt", &[]).await;
    assert_eq!(resp.status, StatusCode::OK);
    assert_eq!(resp.header("content-length"), Some("0"));
    assert!(resp.body.is_empty());
}

#[tokio::test]
async fn head_has_headers_without_body() {
    let fx = ReadFixture::new().await;
    fx.put("peliculas", "a.txt", CONTENT);
    let resp = fx
        .app
        .send(Req::new(Method::HEAD, &fx.url("download", "a.txt")).session(&fx.viewer))
        .await;
    assert_eq!(resp.status, StatusCode::OK);
    assert!(resp.body.is_empty());
    assert_eq!(resp.header("content-length"), Some("20"));
    assert_eq!(resp.header("accept-ranges"), Some("bytes"));
    let resp = fx
        .app
        .send(
            Req::new(Method::HEAD, &fx.url("download", "a.txt"))
                .session(&fx.viewer)
                .header("range", "bytes=0-4"),
        )
        .await;
    assert_eq!(resp.status, StatusCode::PARTIAL_CONTENT);
    assert_eq!(resp.header("content-length"), Some("5"));
}

#[tokio::test]
async fn range_requests() {
    let fx = ReadFixture::new().await;
    fx.put("peliculas", "a.bin", CONTENT);
    for (range, body, content_range) in [
        ("bytes=0-4", &CONTENT[0..5], "bytes 0-4/20"),
        ("bytes=15-", &CONTENT[15..], "bytes 15-19/20"),
        ("bytes=-3", &CONTENT[17..], "bytes 17-19/20"),
        ("bytes=-100", CONTENT, "bytes 0-19/20"),
        ("bytes=10-100", &CONTENT[10..], "bytes 10-19/20"),
    ] {
        let resp = download(&fx, "a.bin", &[("range", range)]).await;
        assert_eq!(resp.status, StatusCode::PARTIAL_CONTENT, "{range}");
        assert_eq!(&resp.body[..], body, "{range}");
        assert_eq!(resp.header("content-range"), Some(content_range), "{range}");
        assert_eq!(
            resp.header("content-length"),
            Some(body.len().to_string().as_str())
        );
    }
    // Fuera del archivo: 416.
    for range in ["bytes=20-", "bytes=50-60", "bytes=-0"] {
        let resp = download(&fx, "a.bin", &[("range", range)]).await;
        fx.app.assert_error(
            &resp,
            StatusCode::RANGE_NOT_SATISFIABLE,
            "RANGE_NOT_SATISFIABLE",
        );
        assert_eq!(resp.header("content-range"), Some("bytes */20"));
    }
    // Varios rangos o ilegible: 200 completo.
    for range in ["bytes=0-1,5-6", "bytes=5-1", "items=0-1", "bytes=x-"] {
        let resp = download(&fx, "a.bin", &[("range", range)]).await;
        assert_eq!(resp.status, StatusCode::OK, "{range}");
        assert_eq!(&resp.body[..], CONTENT);
        assert_eq!(resp.header("content-range"), None);
    }
}

#[tokio::test]
async fn if_range_with_etag_or_date() {
    let fx = ReadFixture::new().await;
    fx.put("peliculas", "a.bin", CONTENT);
    let first = download(&fx, "a.bin", &[]).await;
    let etag = first.header("etag").expect("etag").to_owned();
    let date = first.header("last-modified").expect("fecha").to_owned();
    for validator in [etag.as_str(), date.as_str()] {
        let resp = download(
            &fx,
            "a.bin",
            &[("range", "bytes=0-1"), ("if-range", validator)],
        )
        .await;
        assert_eq!(resp.status, StatusCode::PARTIAL_CONTENT, "{validator}");
        assert_eq!(&resp.body[..], b"01");
    }
    let weak = format!("W/{etag}");
    for validator in ["\"otro\"", weak.as_str(), "Mon, 01 Jan 2001 00:00:00 GMT"] {
        let resp = download(
            &fx,
            "a.bin",
            &[("range", "bytes=0-1"), ("if-range", validator)],
        )
        .await;
        assert_eq!(resp.status, StatusCode::OK, "{validator}");
        assert_eq!(&resp.body[..], CONTENT);
    }
    // El archivo cambia: el ETag anterior deja de valer.
    fx.put("peliculas", "a.bin", b"otro contenido distinto");
    let resp = download(&fx, "a.bin", &[("range", "bytes=0-1"), ("if-range", &etag)]).await;
    assert_eq!(resp.status, StatusCode::OK);
}

#[tokio::test]
async fn downloading_a_folder_is_rejected() {
    let fx = ReadFixture::new().await;
    fx.mkdir("peliculas", "carpeta");
    for path in ["carpeta", ""] {
        let resp = download(&fx, path, &[]).await;
        fx.app
            .assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
        assert_eq!(resp.json()["error"]["message"], "Es una carpeta.");
    }
}

// --- ZIP ----------------------------------------------------------------------------

fn archive_url(share_id: &str) -> String {
    format!("/api/v1/shares/{share_id}/archive")
}

async fn create_archive(fx: &ReadFixture, session: &Session, paths: Value) -> Resp {
    fx.app
        .send(
            Req::post(&archive_url(&fx.peliculas))
                .session(session)
                .json(json!({ "paths": paths })),
        )
        .await
}

async fn archive_id(fx: &ReadFixture, session: &Session, paths: Value) -> (String, String) {
    let resp = create_archive(fx, session, paths).await;
    assert_eq!(resp.status, StatusCode::CREATED, "{}", resp.text());
    let body = resp.json();
    (
        body["archive_id"].as_str().expect("id").to_owned(),
        body["name"].as_str().expect("name").to_owned(),
    )
}

async fn get_archive(fx: &ReadFixture, session: &Session, id: &str) -> Resp {
    fx.app
        .send(Req::get(&format!("{}/{id}", archive_url(&fx.peliculas))).session(session))
        .await
}

fn zip_names(body: &[u8]) -> Vec<String> {
    let archive = ZipArchive::new(Cursor::new(body.to_vec())).expect("ZIP legible");
    let mut names: Vec<String> = archive
        .file_names()
        .map(|n| n.expect("nombre").into_owned())
        .collect();
    names.sort();
    names
}

fn zip_text(body: &[u8], name: &str) -> String {
    let mut archive = ZipArchive::new(Cursor::new(body.to_vec())).expect("ZIP legible");
    let mut text = String::new();
    archive
        .by_name(name)
        .expect("entrada")
        .read_to_string(&mut text)
        .expect("lee");
    text
}

fn sample(fx: &ReadFixture) {
    fx.put("peliculas", "series/t1/e1.mkv", b"episodio 1");
    fx.put("peliculas", "series/t1/.oculto", b"x");
    fx.put("peliculas", "series/t2/e1.mkv", b"episodio 2");
    fx.mkdir("peliculas", "series/vacia");
    fx.put("peliculas", "series/canción.txt", b"letra");
    fx.put("peliculas", "suelto.txt", b"suelto");
    fx.put("peliculas", ".discodrilo/trash/borrado", b"x");
    fx.put("peliculas", "$RECYCLE.BIN/borrado", b"x");
}

#[tokio::test]
async fn zip_of_a_folder_round_trips() {
    let fx = ReadFixture::new().await;
    sample(&fx);
    let resp = create_archive(&fx, &fx.viewer, json!(["series", "series"])).await;
    assert_eq!(resp.status, StatusCode::CREATED, "{}", resp.text());
    let body = resp.json();
    assert_eq!(body["name"], "series.zip");
    let expires = body["expires_at"].as_str().expect("expires_at");
    assert_eq!(expires, "2026-12-06T12:05:00.000Z");
    let id = body["archive_id"].as_str().expect("id");
    assert!(id.len() >= 43);

    let resp = get_archive(&fx, &fx.viewer, id).await;
    assert_eq!(resp.status, StatusCode::OK);
    assert_eq!(resp.header("content-type"), Some("application/zip"));
    assert_eq!(resp.header("x-content-type-options"), Some("nosniff"));
    assert_eq!(
        resp.header("content-disposition"),
        Some("attachment; filename=\"series.zip\"; filename*=UTF-8''series.zip")
    );
    assert_eq!(
        zip_names(&resp.body),
        [
            "series/",
            "series/canción.txt",
            "series/t1/",
            "series/t1/e1.mkv",
            "series/t2/",
            "series/t2/e1.mkv",
            "series/vacia/",
        ]
    );
    assert_eq!(zip_text(&resp.body, "series/t2/e1.mkv"), "episodio 2");
    assert_eq!(zip_text(&resp.body, "series/canción.txt"), "letra");

    // Un solo uso.
    let resp = get_archive(&fx, &fx.viewer, id).await;
    fx.app
        .assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
}

#[tokio::test]
async fn zip_of_selection_and_root() {
    let fx = ReadFixture::new().await;
    sample(&fx);
    let (id, name) = archive_id(
        &fx,
        &fx.viewer,
        json!([
            "series/t1/e1.mkv",
            "series/t2/e1.mkv",
            "suelto.txt",
            "series/vacia"
        ]),
    )
    .await;
    assert_eq!(name, "peliculas.zip");
    let resp = get_archive(&fx, &fx.viewer, &id).await;
    assert_eq!(
        zip_names(&resp.body),
        ["e1 (1).mkv", "e1.mkv", "suelto.txt", "vacia/"]
    );
    assert_eq!(zip_text(&resp.body, "e1 (1).mkv"), "episodio 2");

    // Un único archivo: `<share>.zip`.
    let (_, name) = archive_id(&fx, &fx.viewer, json!(["suelto.txt"])).await;
    assert_eq!(name, "peliculas.zip");

    // La raíz: relativa al share, sin ocultos, `.discodrilo` ni `$RECYCLE.BIN`.
    let (id, name) = archive_id(&fx, &fx.viewer, json!(["", "suelto.txt"])).await;
    assert_eq!(name, "peliculas.zip");
    let resp = get_archive(&fx, &fx.viewer, &id).await;
    let names = zip_names(&resp.body);
    assert_eq!(
        names,
        [
            "series/",
            "series/canción.txt",
            "series/t1/",
            "series/t1/e1.mkv",
            "series/t2/",
            "series/t2/e1.mkv",
            "series/vacia/",
            "suelto.txt",
        ]
    );
}

#[tokio::test]
async fn zip_skips_what_vanished_after_step_one() {
    let fx = ReadFixture::new().await;
    sample(&fx);
    let (id, _) = archive_id(&fx, &fx.viewer, json!(["suelto.txt", "series/t2"])).await;
    std::fs::remove_file(fx.app.shares_dir().join("peliculas/suelto.txt")).expect("borra");
    let resp = get_archive(&fx, &fx.viewer, &id).await;
    assert_eq!(resp.status, StatusCode::OK);
    assert_eq!(zip_names(&resp.body), ["t2/", "t2/e1.mkv"]);
}

#[tokio::test]
async fn zip_ids_are_bound_to_session_share_and_time() {
    let fx = ReadFixture::new().await;
    sample(&fx);

    // Otra sesión del mismo usuario: 404, y el id sigue valiendo para la suya.
    let (id, _) = archive_id(&fx, &fx.viewer, json!(["suelto.txt"])).await;
    let other = fx.app.login_ok(VIEWER, USER_PASSWORD).await;
    let resp = get_archive(&fx, &other, &id).await;
    fx.app
        .assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
    let resp = get_archive(&fx, &fx.admin, &id).await;
    fx.app
        .assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
    // Otro share (el admin tiene acceso a ambos).
    let (admin_id, _) = archive_id(&fx, &fx.admin, json!(["suelto.txt"])).await;
    let resp = fx
        .app
        .send(Req::get(&format!("{}/{admin_id}", archive_url(&fx.archivos))).session(&fx.admin))
        .await;
    fx.app
        .assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
    assert_eq!(
        get_archive(&fx, &fx.viewer, &id).await.status,
        StatusCode::OK
    );
    // Id desconocido.
    let resp = get_archive(&fx, &fx.viewer, "no-existe").await;
    fx.app
        .assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");

    // Caducado a los 5 minutos.
    let (id, _) = archive_id(&fx, &fx.viewer, json!(["suelto.txt"])).await;
    fx.app.advance(time::Duration::minutes(5));
    let resp = get_archive(&fx, &fx.viewer, &id).await;
    fx.app
        .assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
    let (id, _) = archive_id(&fx, &fx.viewer, json!(["suelto.txt"])).await;
    fx.app.advance(time::Duration::seconds(299));
    assert_eq!(
        get_archive(&fx, &fx.viewer, &id).await.status,
        StatusCode::OK
    );
}

#[tokio::test]
async fn zip_permission_is_rechecked_on_download() {
    let fx = ReadFixture::new().await;
    sample(&fx);
    let (id, _) = archive_id(&fx, &fx.viewer, json!(["suelto.txt"])).await;
    let viewer_id = fx.viewer.user_id.clone();
    let resp = fx
        .app
        .send(
            Req::put(&format!("/api/v1/admin/users/{viewer_id}/permissions"))
                .session(&fx.admin)
                .json(json!({ "permissions": [] })),
        )
        .await;
    assert!(resp.status.is_success(), "{}", resp.text());
    let resp = get_archive(&fx, &fx.viewer, &id).await;
    fx.app
        .assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");
}

#[tokio::test]
async fn zip_request_validation() {
    let fx = ReadFixture::new().await;
    sample(&fx);
    let too_many: Vec<String> = (0..1001).map(|_| "suelto.txt".to_owned()).collect();
    for body in [
        json!({ "paths": [] }),
        json!({ "paths": too_many }),
        json!({ "paths": "suelto.txt" }),
        json!({}),
        json!({ "paths": ["suelto.txt"], "extra": 1 }),
    ] {
        let resp = fx
            .app
            .send(
                Req::post(&archive_url(&fx.peliculas))
                    .session(&fx.viewer)
                    .json(body.clone()),
            )
            .await;
        fx.app
            .assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
    }
    // 1000 elementos repetidos se aceptan y se deduplican.
    let thousand: Vec<String> = (0..1000).map(|_| "suelto.txt".to_owned()).collect();
    let (id, _) = archive_id(&fx, &fx.viewer, json!(thousand)).await;
    let resp = get_archive(&fx, &fx.viewer, &id).await;
    assert_eq!(zip_names(&resp.body), ["suelto.txt"]);
}

// --- Symlinks (solo Linux, ADR 0024 §2) --------------------------------------------

#[cfg(target_os = "linux")]
mod symlinks {
    use super::*;
    use std::os::unix::fs::symlink;

    #[tokio::test]
    async fn downloads_and_zip_with_symlinks() {
        let fx = ReadFixture::new().await;
        let outside = tempfile::tempdir().expect("fuera");
        std::fs::write(outside.path().join("secreto"), b"secreto").expect("archivo");
        let base = fx.mkdir("peliculas", "docs");
        fx.put("peliculas", "docs/real.txt", b"real");
        fx.put("peliculas", "sub/dentro.txt", b"dentro");
        fx.put("peliculas", ".discodrilo/trash/t", b"oculto");
        symlink("real.txt", base.join("interno")).expect("symlink");
        symlink("../sub", base.join("carpeta")).expect("symlink");
        symlink(outside.path().join("secreto"), base.join("externo")).expect("symlink");
        symlink(outside.path(), base.join("dirext")).expect("symlink");
        symlink("../.discodrilo/trash/t", base.join("oculto")).expect("symlink");
        symlink("bucle", base.join("bucle")).expect("symlink");

        // Interno: se descarga como su destino.
        let resp = download(&fx, "docs/interno", &[]).await;
        assert_eq!(resp.status, StatusCode::OK);
        assert_eq!(&resp.body[..], b"real");
        let resp = download(&fx, "docs/carpeta/dentro.txt", &[]).await;
        assert_eq!(&resp.body[..], b"dentro");
        // Externo, hacia algo oculto o en bucle: 403 sin revelar nada.
        for name in ["externo", "oculto", "bucle", "dirext/secreto"] {
            let resp = download(&fx, &format!("docs/{name}"), &[]).await;
            assert!(
                matches!(resp.status, StatusCode::FORBIDDEN | StatusCode::NOT_FOUND),
                "{name}: {}",
                resp.status
            );
            assert!(!resp.text().contains("secreto"), "{name}");
        }
        let resp = download(&fx, "docs/externo", &[]).await;
        fx.app
            .assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");

        // Un enlace deshabilitado no se puede pedir en un ZIP.
        for name in ["externo", "dirext", "oculto", "bucle"] {
            let resp = create_archive(&fx, &fx.viewer, json!([format!("docs/{name}")])).await;
            fx.app
                .assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");
        }
        // El ZIP incluye el symlink interno a archivo y no recorre los de carpeta
        // ni incluye los deshabilitados.
        let (id, _) = archive_id(&fx, &fx.viewer, json!(["docs"])).await;
        let resp = get_archive(&fx, &fx.viewer, &id).await;
        assert_eq!(resp.status, StatusCode::OK);
        assert_eq!(
            zip_names(&resp.body),
            ["docs/", "docs/interno", "docs/real.txt"]
        );
        assert_eq!(zip_text(&resp.body, "docs/interno"), "real");
    }
}

#[tokio::test]
async fn range_on_empty_file_and_huge_numbers() {
    let fx = ReadFixture::new().await;
    fx.put("peliculas", "vacio.bin", b"");
    fx.put("peliculas", "a.bin", CONTENT);
    // Archivo de 0 bytes: no hay rango posible.
    let resp = download(&fx, "vacio.bin", &[("range", "bytes=0-")]).await;
    fx.app.assert_error(
        &resp,
        StatusCode::RANGE_NOT_SATISFIABLE,
        "RANGE_NOT_SATISFIABLE",
    );
    assert_eq!(resp.header("content-range"), Some("bytes */0"));
    let resp = download(&fx, "vacio.bin", &[]).await;
    assert_eq!(resp.status, StatusCode::OK);
    assert_eq!(resp.header("content-length"), Some("0"));
    assert!(resp.body.is_empty());
    // Números que no caben en 64 bits: se ignora el rango (200 completo).
    for range in [
        "bytes=0-99999999999999999999999",
        "bytes=99999999999999999999999-",
        "bytes=-99999999999999999999999",
    ] {
        let resp = download(&fx, "a.bin", &[("range", range)]).await;
        assert_eq!(resp.status, StatusCode::OK, "{range}");
        assert_eq!(&resp.body[..], CONTENT, "{range}");
        assert_eq!(resp.header("content-range"), None, "{range}");
    }
}

#[tokio::test]
async fn head_on_archive_is_405_and_keeps_the_id() {
    let fx = ReadFixture::new().await;
    sample(&fx);
    let (id, _) = archive_id(&fx, &fx.viewer, json!(["suelto.txt"])).await;
    let resp = fx
        .app
        .send(
            Req::new(
                Method::HEAD,
                &format!("{}/{id}", archive_url(&fx.peliculas)),
            )
            .session(&fx.viewer),
        )
        .await;
    assert_eq!(resp.status, StatusCode::METHOD_NOT_ALLOWED);
    assert_eq!(resp.header("allow"), Some("GET"));
    assert!(resp.body.is_empty());
    assert_eq!(fx.app.state.archives.len(), 1, "el id sigue pendiente");
    assert_eq!(
        fx.app.state.archive_slots.available_permits(),
        discodrilo::downloads::archive::MAX_CONCURRENT_ARCHIVES
    );
    // El `GET` posterior funciona.
    let resp = get_archive(&fx, &fx.viewer, &id).await;
    assert_eq!(resp.status, StatusCode::OK);
    assert_eq!(zip_names(&resp.body), ["suelto.txt"]);
}

#[tokio::test]
async fn zip_ids_are_capped_per_session() {
    let fx = ReadFixture::new().await;
    sample(&fx);
    let cap = discodrilo::downloads::archive::MAX_PENDING_PER_SESSION;
    let mut ids = Vec::new();
    for _ in 0..cap {
        ids.push(archive_id(&fx, &fx.viewer, json!(["suelto.txt"])).await.0);
    }
    let resp = create_archive(&fx, &fx.viewer, json!(["suelto.txt"])).await;
    fx.app.assert_error(&resp, StatusCode::CONFLICT, "CONFLICT");
    assert_eq!(
        resp.json()["error"]["message"],
        "Demasiadas descargas ZIP pendientes; espera unos minutos."
    );
    // Otra sesión no se ve afectada.
    let other = fx.app.login_ok(VIEWER, USER_PASSWORD).await;
    archive_id(&fx, &other, json!(["suelto.txt"])).await;
    // Consumir uno deja hueco.
    let resp = get_archive(&fx, &fx.viewer, &ids[0]).await;
    assert_eq!(resp.status, StatusCode::OK);
    archive_id(&fx, &fx.viewer, json!(["suelto.txt"])).await;
    // Al caducar los pendientes se puede volver a pedir.
    let resp = create_archive(&fx, &fx.viewer, json!(["suelto.txt"])).await;
    assert_eq!(resp.status, StatusCode::CONFLICT);
    fx.app.advance(time::Duration::minutes(5));
    archive_id(&fx, &fx.viewer, json!(["suelto.txt"])).await;
}

#[tokio::test]
async fn zip_waits_for_a_free_slot() {
    let fx = ReadFixture::new().await;
    sample(&fx);
    let slots = fx.app.state.archive_slots.clone();
    let all = discodrilo::downloads::archive::MAX_CONCURRENT_ARCHIVES;
    let held = slots
        .clone()
        .acquire_many_owned(u32::try_from(all).expect("u32"))
        .await
        .expect("turnos");
    // Sin turnos libres la descarga no termina; al abandonarla no queda nada.
    let (id, _) = archive_id(&fx, &fx.viewer, json!(["suelto.txt"])).await;
    let waited = tokio::time::timeout(
        std::time::Duration::from_millis(300),
        get_archive(&fx, &fx.viewer, &id),
    )
    .await;
    assert!(waited.is_err(), "esperaba turno");
    drop(held);
    let (id, _) = archive_id(&fx, &fx.viewer, json!(["suelto.txt"])).await;
    let resp = get_archive(&fx, &fx.viewer, &id).await;
    assert_eq!(resp.status, StatusCode::OK);
    assert_eq!(zip_names(&resp.body), ["suelto.txt"]);
    // Terminado el ZIP, el turno vuelve.
    let _all = tokio::time::timeout(
        std::time::Duration::from_secs(5),
        slots.acquire_many(u32::try_from(all).expect("u32")),
    )
    .await
    .expect("turnos liberados");
}

#[cfg(unix)]
#[tokio::test]
async fn zip_replaces_backslashes_in_names() {
    let fx = ReadFixture::new().await;
    fx.put("peliculas", r"docs/a\b.txt", b"barra");
    fx.put("peliculas", r"docs/c\d/e.txt", b"e");
    let (id, _) = archive_id(&fx, &fx.viewer, json!(["docs"])).await;
    let resp = get_archive(&fx, &fx.viewer, &id).await;
    assert_eq!(resp.status, StatusCode::OK);
    assert_eq!(
        zip_names(&resp.body),
        ["docs/", "docs/a_b.txt", "docs/c_d/", "docs/c_d/e.txt"]
    );
    assert_eq!(zip_text(&resp.body, "docs/a_b.txt"), "barra");
    let (id, _) = archive_id(&fx, &fx.viewer, json!([r"docs/a\b.txt"])).await;
    let resp = get_archive(&fx, &fx.viewer, &id).await;
    assert_eq!(zip_names(&resp.body), ["a_b.txt"]);
}
