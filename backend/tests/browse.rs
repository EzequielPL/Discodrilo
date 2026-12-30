//! Fase 2: listado paginado, información y búsqueda (RF-4, RF-10, ADR 0024), matriz
//! de permisos de todos los endpoints de lectura (ADR 0014) y rutas manipuladas
//! (ADR 0007, 0016, 0020).

mod common;

use axum::http::StatusCode;
use common::{encode, share_url, ReadFixture, Req, Session};
use serde_json::{json, Value};

/// Peticiones de cada endpoint de lectura sobre un share, con un id de ZIP dado.
fn read_requests(share_id: &str, archive_id: &str) -> Vec<Req> {
    vec![
        Req::get(&share_url(share_id, "entries", "")),
        Req::get(&share_url(share_id, "info", "peli.mkv")),
        Req::get(&format!("/api/v1/shares/{share_id}/search?q=peli")),
        Req::get(&share_url(share_id, "download", "peli.mkv")),
        Req::new(
            axum::http::Method::HEAD,
            &share_url(share_id, "download", "peli.mkv"),
        ),
        Req::post(&format!("/api/v1/shares/{share_id}/archive"))
            .json(json!({ "paths": ["peli.mkv"] })),
        Req::get(&format!("/api/v1/shares/{share_id}/archive/{archive_id}")),
    ]
}

async fn new_archive(fx: &ReadFixture, session: &Session) -> String {
    let resp = fx
        .app
        .send(
            Req::post(&format!("/api/v1/shares/{}/archive", fx.peliculas))
                .session(session)
                .json(json!({ "paths": ["peli.mkv"] })),
        )
        .await;
    assert_eq!(resp.status, StatusCode::CREATED, "{}", resp.text());
    resp.json()["archive_id"]
        .as_str()
        .expect("archive_id")
        .to_owned()
}

#[tokio::test]
async fn permission_matrix_on_every_read_endpoint() {
    let fx = ReadFixture::new().await;
    fx.put("peliculas", "peli.mkv", b"contenido");
    let app = &fx.app;

    // Sin sesión: 401.
    for req in read_requests(&fx.peliculas, "x") {
        let uri = req.uri().to_owned();
        let resp = app.send(req).await;
        assert_eq!(resp.status, StatusCode::UNAUTHORIZED, "{uri}");
        if resp.body.is_empty() {
            continue; // HEAD no tiene cuerpo.
        }
        app.assert_error(&resp, StatusCode::UNAUTHORIZED, "UNAUTHENTICATED");
    }
    // Usuario sin acceso: 403 (aunque el id de ZIP no exista).
    for req in read_requests(&fx.peliculas, "x") {
        let uri = req.uri().to_owned();
        let resp = app.send(req.session(&fx.outsider)).await;
        assert_eq!(resp.status, StatusCode::FORBIDDEN, "{uri}");
        if !resp.body.is_empty() {
            app.assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");
        }
    }
    // Share con `ver` en otro share: 403.
    for req in read_requests(&fx.archivos, "x") {
        let uri = req.uri().to_owned();
        let resp = app.send(req.session(&fx.viewer)).await;
        assert_eq!(resp.status, StatusCode::FORBIDDEN, "{uri}");
    }
    // Id de share inexistente: 404.
    for req in read_requests("no-existe", "x") {
        let uri = req.uri().to_owned();
        let resp = app.send(req.session(&fx.admin)).await;
        assert_eq!(resp.status, StatusCode::NOT_FOUND, "{uri}");
    }
    // `ver` y admin: correcto.
    for session in [&fx.viewer, &fx.admin] {
        let archive_id = new_archive(&fx, session).await;
        for req in read_requests(&fx.peliculas, &archive_id) {
            let uri = req.uri().to_owned();
            let resp = app.send(req.session(session)).await;
            assert!(
                resp.status.is_success(),
                "{uri}: {} {}",
                resp.status,
                resp.text()
            );
        }
    }
}

#[tokio::test]
async fn archive_creation_requires_csrf() {
    let fx = ReadFixture::new().await;
    fx.put("peliculas", "peli.mkv", b"x");
    let resp = fx
        .app
        .send(
            Req::post(&format!("/api/v1/shares/{}/archive", fx.peliculas))
                .cookie(&fx.viewer.token)
                .json(json!({ "paths": ["peli.mkv"] })),
        )
        .await;
    fx.app
        .assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");
}

#[tokio::test]
async fn manipulated_paths_are_rejected() {
    let fx = ReadFixture::new().await;
    fx.put("peliculas", "docs/a.txt", b"x");
    fx.put("peliculas", ".discodrilo/trash/t", b"x");
    fx.put("peliculas", "docs/.secreto", b"x");
    fx.put("peliculas", ".oculto/b.txt", b"x");
    let app = &fx.app;

    for endpoint in ["entries", "info", "download", "preview"] {
        for raw in [
            "../archivos",
            "docs/../../x",
            "/etc/passwd",
            "docs//a.txt",
            "a\0b",
        ] {
            let resp = app
                .send(Req::get(&fx.url(endpoint, raw)).session(&fx.admin))
                .await;
            app.assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
        }
        // `%2e%2e` llega decodificado como `..`.
        let resp = app
            .send(
                Req::get(&format!(
                    "/api/v1/shares/{}/{endpoint}?path=%2e%2e/archivos",
                    fx.peliculas
                ))
                .session(&fx.admin),
            )
            .await;
        app.assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
        // Ocultos por ruta directa: 404 (ADR 0024 §4).
        for raw in [
            ".discodrilo",
            ".discodrilo/trash/t",
            "docs/.secreto",
            ".oculto",
            ".oculto/b.txt",
        ] {
            let resp = app
                .send(Req::get(&fx.url(endpoint, raw)).session(&fx.admin))
                .await;
            app.assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
        }
        let resp = app
            .send(Req::get(&fx.url(endpoint, "docs/nada")).session(&fx.admin))
            .await;
        app.assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
    }
    // Lo mismo en el ZIP.
    for (raw, status) in [
        ("../x", StatusCode::BAD_REQUEST),
        (".discodrilo", StatusCode::NOT_FOUND),
        ("docs/nada", StatusCode::NOT_FOUND),
    ] {
        let resp = app
            .send(
                Req::post(&format!("/api/v1/shares/{}/archive", fx.peliculas))
                    .session(&fx.admin)
                    .json(json!({ "paths": ["docs", raw] })),
            )
            .await;
        assert_eq!(resp.status, status, "{raw}: {}", resp.text());
    }
}

#[cfg(unix)]
#[tokio::test]
async fn backslash_names_are_listed_and_downloaded() {
    let fx = ReadFixture::new().await;
    fx.put("peliculas", r"docs/a\b.txt", b"barra");
    let resp = fx
        .app
        .send(Req::get(&fx.url("entries", "docs")).session(&fx.viewer))
        .await;
    assert_eq!(resp.status, StatusCode::OK);
    assert_eq!(resp.json()["entries"][0]["name"], r"a\b.txt");
    assert_eq!(resp.json()["entries"][0]["path"], r"docs/a\b.txt");
    let resp = fx
        .app
        .send(Req::get(&fx.url("download", r"docs/a\b.txt")).session(&fx.viewer))
        .await;
    assert_eq!(resp.status, StatusCode::OK);
    assert_eq!(&resp.body[..], b"barra");
}

// --- Listado ------------------------------------------------------------------------

async fn list(fx: &ReadFixture, query: &str) -> (StatusCode, Value) {
    let resp = fx
        .app
        .send(
            Req::get(&format!("/api/v1/shares/{}/entries?{query}", fx.peliculas))
                .session(&fx.viewer),
        )
        .await;
    let body = if resp.body.is_empty() {
        Value::Null
    } else {
        resp.json()
    };
    (resp.status, body)
}

fn names(body: &Value) -> Vec<String> {
    body["entries"]
        .as_array()
        .expect("entries")
        .iter()
        .map(|e| e["name"].as_str().expect("name").to_owned())
        .collect()
}

#[tokio::test]
async fn listing_shape_sort_and_hidden() {
    let fx = ReadFixture::new().await;
    fx.put("peliculas", "b.txt", b"123");
    fx.put("peliculas", "Árbol/x", b"");
    fx.put("peliculas", "a.mp4", b"12345");
    fx.put("peliculas", "Carpeta/y", b"");
    fx.put("peliculas", "c.TXT", b"1");
    fx.put("peliculas", ".oculto", b"x");
    fx.mkdir("peliculas", ".discodrilo/trash");

    let (status, body) = list(&fx, "").await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["path"], "");
    assert_eq!(body["total"], 5);
    assert_eq!(body["folders"], 2);
    assert_eq!(body["next_cursor"], Value::Null);
    assert_eq!(
        names(&body),
        ["Árbol", "Carpeta", "a.mp4", "b.txt", "c.TXT"]
    );
    let video = &body["entries"][2];
    assert_eq!(video["path"], "a.mp4");
    assert_eq!(video["kind"], "file");
    assert_eq!(video["size"], 5);
    assert_eq!(video["mime"], "video/mp4");
    assert_eq!(video["symlink"], false);
    assert_eq!(video["disabled"], false);
    let modified = video["modified"].as_str().expect("fecha");
    assert!(
        modified.ends_with('Z') && modified.len() == 24,
        "{modified}"
    );
    let dir = &body["entries"][0];
    assert_eq!(dir["kind"], "dir");
    assert_eq!(dir["size"], Value::Null);
    assert_eq!(dir["mime"], Value::Null);

    let (_, body) = list(&fx, "sort=name&order=desc").await;
    assert_eq!(
        names(&body),
        ["Carpeta", "Árbol", "c.TXT", "b.txt", "a.mp4"]
    );
    let (_, body) = list(&fx, "sort=size&order=desc").await;
    assert_eq!(
        names(&body),
        ["Árbol", "Carpeta", "a.mp4", "b.txt", "c.TXT"]
    );
    let (_, body) = list(&fx, "sort=size").await;
    assert_eq!(
        names(&body),
        ["Árbol", "Carpeta", "c.TXT", "b.txt", "a.mp4"]
    );
    let (_, body) = list(&fx, "sort=kind").await;
    assert_eq!(
        names(&body),
        ["Árbol", "Carpeta", "a.mp4", "b.txt", "c.TXT"]
    );
    let (status, _) = list(&fx, "sort=modified&order=desc").await;
    assert_eq!(status, StatusCode::OK);

    // Subcarpeta.
    let (_, body) = list(&fx, "path=Carpeta").await;
    assert_eq!(body["path"], "Carpeta");
    assert_eq!(names(&body), ["y"]);
    assert_eq!(body["entries"][0]["path"], "Carpeta/y");
}

#[tokio::test]
async fn listing_paginates_with_cursor() {
    let fx = ReadFixture::new().await;
    for i in 0..25 {
        fx.put("peliculas", &format!("f{i:02}.txt"), &vec![b'x'; i]);
    }
    for i in 0..3 {
        fx.mkdir("peliculas", &format!("d{i}"));
    }
    for (sort, order) in [("name", "asc"), ("size", "desc"), ("modified", "asc")] {
        let (_, all) = list(&fx, &format!("sort={sort}&order={order}&limit=1000")).await;
        let expected = names(&all);
        assert_eq!(expected.len(), 28);
        let mut seen = Vec::new();
        let mut cursor: Option<String> = None;
        let mut pages = 0;
        loop {
            let mut query = format!("sort={sort}&order={order}&limit=10");
            if let Some(c) = &cursor {
                query.push_str(&format!("&cursor={}", encode(c)));
            }
            let (status, body) = list(&fx, &query).await;
            assert_eq!(status, StatusCode::OK, "{body}");
            assert_eq!(body["total"], 28);
            assert_eq!(body["folders"], 3);
            pages += 1;
            seen.extend(names(&body));
            match body["next_cursor"].as_str() {
                Some(next) => cursor = Some(next.to_owned()),
                None => break,
            }
        }
        assert_eq!(pages, 3);
        assert_eq!(seen, expected, "{sort} {order}");
    }

    // Cursor de otro orden o mal formado: 400.
    let (_, first) = list(&fx, "limit=10").await;
    let cursor = first["next_cursor"].as_str().expect("cursor").to_owned();
    for query in [
        format!("sort=size&limit=10&cursor={}", encode(&cursor)),
        format!("order=desc&limit=10&cursor={}", encode(&cursor)),
        "cursor=basura!".to_owned(),
        "cursor=e30".to_owned(),
    ] {
        let (status, body) = list(&fx, &query).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{query}");
        assert_eq!(body["error"]["code"], "INVALID_INPUT");
    }
    // Límites.
    for query in [
        "limit=0",
        "limit=1001",
        "limit=-1",
        "limit=x",
        "sort=tipo",
        "order=up",
    ] {
        let (status, body) = list(&fx, query).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{query}");
        assert_eq!(body["error"]["code"], "INVALID_INPUT");
    }
    let (_, body) = list(&fx, "limit=1").await;
    assert_eq!(names(&body), ["d0"]);
    let (_, body) = list(&fx, "limit=1000").await;
    assert_eq!(names(&body).len(), 28);
    let (_, body) = list(&fx, "").await;
    assert_eq!(names(&body).len(), 28);
}

#[tokio::test]
async fn listing_a_file_is_rejected() {
    let fx = ReadFixture::new().await;
    fx.put("peliculas", "a.txt", b"x");
    let resp = fx
        .app
        .send(Req::get(&fx.url("entries", "a.txt")).session(&fx.viewer))
        .await;
    fx.app
        .assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
    assert_eq!(resp.json()["error"]["message"], "No es una carpeta.");
}

// --- Información --------------------------------------------------------------------

#[tokio::test]
async fn info_of_root_folder_and_file() {
    let fx = ReadFixture::new().await;
    fx.put("peliculas", "docs/canción.mp3", b"abc");
    let app = &fx.app;
    let get = |path: &str| Req::get(&fx.url("info", path)).session(&fx.viewer);

    let root = app.send(get("")).await.json();
    assert_eq!(root["name"], "peliculas");
    assert_eq!(root["path"], "");
    assert_eq!(root["kind"], "dir");
    // Sin `path` es la raíz.
    let resp = app
        .send(Req::get(&format!("/api/v1/shares/{}/info", fx.peliculas)).session(&fx.viewer))
        .await;
    assert_eq!(resp.json()["name"], "peliculas");

    let dir = app.send(get("docs")).await.json();
    assert_eq!(
        (dir["name"].clone(), dir["kind"].clone()),
        (json!("docs"), json!("dir"))
    );
    let file = app.send(get("docs/canción.mp3")).await.json();
    assert_eq!(file["name"], "canción.mp3");
    assert_eq!(file["path"], "docs/canción.mp3");
    assert_eq!(file["size"], 3);
    assert_eq!(file["mime"], "audio/mpeg");
}

// --- Búsqueda -----------------------------------------------------------------------

async fn search(fx: &ReadFixture, q: &str) -> (StatusCode, Value) {
    let resp = fx
        .app
        .send(
            Req::get(&format!(
                "/api/v1/shares/{}/search?q={}",
                fx.peliculas,
                encode(q)
            ))
            .session(&fx.viewer),
        )
        .await;
    (resp.status, resp.json())
}

fn result_paths(body: &Value) -> Vec<String> {
    let mut paths: Vec<String> = body["results"]
        .as_array()
        .expect("results")
        .iter()
        .map(|e| e["path"].as_str().expect("path").to_owned())
        .collect();
    paths.sort();
    paths
}

#[tokio::test]
async fn search_ignores_case_and_accents_and_hidden() {
    let fx = ReadFixture::new().await;
    fx.put("peliculas", "música/Mi Canción.mp3", b"");
    fx.put("peliculas", "otros/CANCION-2.txt", b"");
    fx.put("peliculas", "otros/cancionero/nota", b"");
    fx.put("peliculas", "otros/.cancion-oculta", b"");
    fx.put("peliculas", ".discodrilo/trash/cancion", b"");
    fx.put("peliculas", "nada.txt", b"");

    let (status, body) = search(&fx, "  canción ").await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["query"], "canción");
    assert_eq!(body["truncated"], false);
    assert_eq!(body["limit_reason"], Value::Null);
    assert_eq!(
        result_paths(&body),
        [
            "música/Mi Canción.mp3",
            "otros/CANCION-2.txt",
            "otros/cancionero"
        ]
    );
    let (_, body) = search(&fx, "MUSICA").await;
    assert_eq!(result_paths(&body), ["música"]);
    assert_eq!(body["results"][0]["kind"], "dir");
    let (_, body) = search(&fx, "inexistente").await;
    assert_eq!(body["results"], json!([]));
}

#[tokio::test]
async fn search_stops_at_200_results() {
    let fx = ReadFixture::new().await;
    for i in 0..250 {
        fx.put("peliculas", &format!("lote/{}/serie-{i}.mkv", i % 5), b"");
    }
    let (status, body) = search(&fx, "SERIE").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["results"].as_array().map(Vec::len), Some(200));
    assert_eq!(body["truncated"], true);
    assert_eq!(body["limit_reason"], "count");
}

#[tokio::test]
async fn search_validates_query() {
    let fx = ReadFixture::new().await;
    let long = "a".repeat(256);
    for q in ["", "   ", long.as_str()] {
        let (status, body) = search(&fx, q).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{q:?}");
        assert_eq!(body["error"]["code"], "INVALID_INPUT");
    }
    let resp = fx
        .app
        .send(Req::get(&format!("/api/v1/shares/{}/search", fx.peliculas)).session(&fx.viewer))
        .await;
    fx.app
        .assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
    let (status, _) = search(&fx, &"ñ".repeat(255)).await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn search_starts_at_the_open_folder() {
    let fx = ReadFixture::new().await;
    fx.put("peliculas", "nota-1.txt", b"");
    fx.put("peliculas", "b/nota-2.txt", b"");
    fx.put("peliculas", "a/b/c/nota-3.txt", b"hola");
    let found = async |from: &str| {
        let url = format!(
            "/api/v1/shares/{}/search?q=nota&from={}",
            fx.peliculas,
            encode(from)
        );
        let resp = fx.app.send(Req::get(&url).session(&fx.viewer)).await;
        (resp.status, resp.json())
    };
    // En el orden en que llegan.
    let paths = |body: &Value| -> Vec<String> {
        let results = body["results"].as_array().expect("results");
        results
            .iter()
            .map(|e| e["path"].as_str().expect("path").to_owned())
            .collect()
    };
    // Solo cambia el orden: el resto del share también sale, sin repetirse.
    let (status, body) = found("a/b").await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(
        paths(&body),
        ["a/b/c/nota-3.txt", "nota-1.txt", "b/nota-2.txt"]
    );
    assert_eq!(body["results"][0]["size"], 4);
    // Si ya no existe o no se puede ver, se busca en todo igual.
    for from in ["", "borrada", ".discodrilo/trash", "nota-1.txt"] {
        let (_, body) = found(from).await;
        assert_eq!(
            paths(&body),
            ["nota-1.txt", "b/nota-2.txt", "a/b/c/nota-3.txt"],
            "{from}"
        );
    }
    for from in ["../archivos", "/etc", "a//b"] {
        let (status, body) = found(from).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{from}");
        assert_eq!(body["error"]["code"], "INVALID_INPUT");
    }
}

#[tokio::test]
async fn search_times_out_while_waiting_for_a_slot() {
    let fx = ReadFixture::new().await;
    fx.put("peliculas", "a.txt", b"");
    let state = &fx.app.state;
    // Se ocupan los 4 turnos: la búsqueda espera y agota su tiempo esperando.
    let held = state
        .search_slots
        .clone()
        .acquire_many_owned(discodrilo::search::MAX_CONCURRENT as u32)
        .await
        .expect("turnos");
    let principal = discodrilo::auth::Principal {
        user_id: fx.admin.user_id.clone(),
        username: common::ADMIN.to_owned(),
        role: discodrilo::permissions::Role::Admin,
    };
    let outcome = discodrilo::search::search_within(
        state,
        &principal,
        &fx.peliculas,
        "a",
        "",
        std::time::Duration::from_millis(50),
    )
    .await
    .expect("búsqueda");
    assert!(outcome.results.is_empty());
    assert!(outcome.truncated);
    assert_eq!(
        outcome.limit_reason,
        Some(discodrilo::search::LimitReason::Timeout)
    );
    drop(held);
    let outcome = discodrilo::search::search_within(
        state,
        &principal,
        &fx.peliculas,
        "a",
        "",
        std::time::Duration::from_secs(10),
    )
    .await
    .expect("búsqueda");
    assert_eq!(outcome.results.len(), 1);
}

// --- Symlinks (solo Linux, ADR 0024 §2) --------------------------------------------

#[cfg(target_os = "linux")]
mod symlinks {
    use super::*;
    use std::os::unix::fs::symlink;

    #[tokio::test]
    async fn listing_info_and_search_with_symlinks() {
        let fx = ReadFixture::new().await;
        let outside = tempfile::tempdir().expect("fuera");
        std::fs::write(outside.path().join("secreto-buscado"), b"x").expect("archivo");
        std::fs::create_dir(outside.path().join("dir-buscado")).expect("dir");
        let base = fx.mkdir("peliculas", "docs");
        fx.put("peliculas", "docs/real-buscado.txt", b"hola");
        fx.put("peliculas", "sub/dentro-buscado.txt", b"x");
        symlink("real-buscado.txt", base.join("interno-buscado")).expect("symlink");
        symlink("../sub", base.join("carpeta-enlazada")).expect("symlink");
        symlink(
            outside.path().join("secreto-buscado"),
            base.join("externo-buscado"),
        )
        .expect("symlink");
        symlink(outside.path(), base.join("dirext")).expect("symlink");
        symlink("bucle", base.join("bucle")).expect("symlink");
        symlink("no-existe", base.join("roto")).expect("symlink");

        let resp = fx
            .app
            .send(Req::get(&fx.url("entries", "docs")).session(&fx.viewer))
            .await;
        assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
        let body = resp.json();
        let text = resp.text();
        assert!(!text.contains(&*outside.path().to_string_lossy()));
        let get = |name: &str| {
            body["entries"]
                .as_array()
                .expect("entries")
                .iter()
                .find(|e| e["name"] == name)
                .unwrap_or_else(|| panic!("{name}"))
                .clone()
        };
        let interno = get("interno-buscado");
        assert_eq!(
            (
                interno["kind"].clone(),
                interno["symlink"].clone(),
                interno["size"].clone()
            ),
            (json!("file"), json!(true), json!(4))
        );
        assert_eq!(get("carpeta-enlazada")["kind"], "dir");
        for name in ["externo-buscado", "dirext", "bucle", "roto"] {
            let e = get(name);
            assert_eq!(e["kind"], "other", "{name}");
            assert_eq!(e["disabled"], true, "{name}");
            assert_eq!(e["symlink"], true, "{name}");
            // `info` lo describe igual que el listado.
            let info = fx
                .app
                .send(Req::get(&fx.url("info", &format!("docs/{name}"))).session(&fx.viewer))
                .await;
            assert_eq!(info.status, StatusCode::OK, "{name}: {}", info.text());
            assert_eq!(info.json(), e, "{name}");
        }
        // A través de un enlace deshabilitado: no se puede listar.
        let resp = fx
            .app
            .send(Req::get(&fx.url("entries", "docs/dirext")).session(&fx.viewer))
            .await;
        assert!(resp.status.is_client_error(), "{}", resp.status);
        let resp = fx
            .app
            .send(Req::get(&fx.url("info", "docs/dirext/secreto-buscado")).session(&fx.viewer))
            .await;
        assert!(resp.status.is_client_error(), "{}", resp.status);
        // El symlink interno a carpeta se puede listar.
        let resp = fx
            .app
            .send(Req::get(&fx.url("entries", "docs/carpeta-enlazada")).session(&fx.viewer))
            .await;
        assert_eq!(names(&resp.json()), ["dentro-buscado.txt"]);

        // La búsqueda incluye el symlink interno a archivo, no recorre los symlinks
        // a carpetas y omite los deshabilitados.
        let (_, body) = search(&fx, "buscado").await;
        assert_eq!(
            result_paths(&body),
            [
                "docs/interno-buscado",
                "docs/real-buscado.txt",
                "sub/dentro-buscado.txt"
            ]
        );
    }
}

#[tokio::test]
async fn listing_thousands_of_entries() {
    const COUNT: usize = 3000;
    let fx = ReadFixture::new().await;
    let dir = fx.mkdir("peliculas", "muchos");
    for i in 0..COUNT {
        std::fs::File::create(dir.join(format!("f{i:04}.txt"))).expect("archivo");
    }
    let expected: Vec<String> = (0..COUNT).map(|i| format!("f{i:04}.txt")).collect();
    let mut seen = Vec::new();
    let mut cursor: Option<String> = None;
    let mut pages = 0;
    loop {
        let mut query = "path=muchos&limit=1000".to_owned();
        if let Some(c) = &cursor {
            query.push_str(&format!("&cursor={}", encode(c)));
        }
        let (status, body) = list(&fx, &query).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["total"], COUNT);
        pages += 1;
        let page = names(&body);
        assert!(page.len() <= 1000);
        seen.extend(page);
        match body["next_cursor"].as_str() {
            Some(next) => cursor = Some(next.to_owned()),
            None => break,
        }
        assert!(pages < 10, "el cursor no avanza");
    }
    assert_eq!(pages, 3);
    let unique: std::collections::HashSet<&String> = seen.iter().collect();
    assert_eq!(unique.len(), COUNT);
    assert_eq!(seen, expected);
}

#[tokio::test]
async fn unmounted_share_is_503_on_every_read_endpoint() {
    let ReadFixture {
        app,
        admin,
        viewer,
        peliculas,
        ..
    } = ReadFixture::new().await;
    std::fs::write(app.shares_dir().join("peliculas/peli.mkv"), b"x").expect("archivo");
    let app = app
        .restart_with(|dir| std::fs::remove_dir_all(dir.join("peliculas")).expect("borra share"))
        .await;
    for session in [&viewer, &admin] {
        for req in read_requests(&peliculas, "x") {
            let uri = req.uri().to_owned();
            let resp = app.send(req.session(session)).await;
            assert_eq!(resp.status, StatusCode::SERVICE_UNAVAILABLE, "{uri}");
            if !resp.body.is_empty() {
                app.assert_error(&resp, StatusCode::SERVICE_UNAVAILABLE, "SHARE_UNAVAILABLE");
            }
        }
    }
}

#[cfg(unix)]
#[tokio::test]
async fn backslash_names_are_found_by_search() {
    let fx = ReadFixture::new().await;
    fx.put("peliculas", r"docs/serie\temporada.mkv", b"x");
    fx.put("peliculas", r"otra\carpeta/nota.txt", b"x");
    let (status, body) = search(&fx, "temporada").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(result_paths(&body), [r"docs/serie\temporada.mkv"]);
    assert_eq!(body["results"][0]["name"], r"serie\temporada.mkv");
    let (_, body) = search(&fx, r"a\c").await;
    assert_eq!(result_paths(&body), [r"otra\carpeta"]);
    let (_, body) = search(&fx, "nota").await;
    assert_eq!(result_paths(&body), [r"otra\carpeta/nota.txt"]);
}
