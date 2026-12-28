//! Fase 4: subida reanudable tus 1.0 (RF-5, ADR 0005, ADR 0026): protocolo, offsets,
//! cortes, publicación atómica con conflictos, permisos, `ro`, plan de subida,
//! limpieza a 24 h y conciliación al arrancar.

mod common;

use std::io;
use std::sync::Arc;
use std::task::Poll;

use axum::body::{Body, Bytes};
use axum::http::StatusCode;
use base64::Engine;
use common::{EditFixture, Req, Resp, Session, ADMIN_PASSWORD, EDITOR, T0, USER_PASSWORD};
use discodrilo::db::uploads::{self as uploads_db, UploadRow};
use discodrilo::maintenance;
use discodrilo::uploads::{ConflictReason, Policy, UploadState};
use futures_util::StreamExt;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use time::Duration;

const TUS: &str = "1.0.0";
const OFFSET_STREAM: &str = "application/offset+octet-stream";
const MIB: usize = 1024 * 1024;

fn b64(value: &str) -> String {
    base64::engine::general_purpose::STANDARD.encode(value)
}

fn metadata(share: &str, path: &str, policy: &str) -> String {
    format!(
        "share_id {},path {},policy {},filename {}",
        b64(share),
        b64(path),
        b64(policy),
        b64("ignorado.bin")
    )
}

fn create_req(session: &Session, share: &str, path: &str, policy: &str, length: u64) -> Req {
    Req::post("/api/v1/uploads")
        .session(session)
        .header("tus-resumable", TUS)
        .header("upload-length", &length.to_string())
        .header("upload-metadata", &metadata(share, path, policy))
}

async fn create(
    fx: &EditFixture,
    session: &Session,
    path: &str,
    policy: &str,
    length: u64,
) -> Resp {
    fx.app
        .send(create_req(session, &fx.peliculas, path, policy, length))
        .await
}

/// Crea una subida en `peliculas` y devuelve su id.
async fn create_ok(
    fx: &EditFixture,
    session: &Session,
    path: &str,
    policy: &str,
    length: u64,
) -> String {
    let resp = create(fx, session, path, policy, length).await;
    assert_eq!(resp.status, StatusCode::CREATED, "{}", resp.text());
    assert_eq!(resp.header("tus-resumable"), Some(TUS));
    let location = resp.header("location").expect("Location").to_owned();
    let id = location
        .strip_prefix("/api/v1/uploads/")
        .expect("ruta absoluta del servidor, sin host");
    assert!(!id.is_empty() && !id.contains('/'));
    id.to_owned()
}

fn url(id: &str) -> String {
    format!("/api/v1/uploads/{id}")
}

fn patch_req(session: &Session, id: &str, offset: u64, body: impl Into<Body>) -> Req {
    Req::patch(&url(id))
        .session(session)
        .header("tus-resumable", TUS)
        .header("content-type", OFFSET_STREAM)
        .header("upload-offset", &offset.to_string())
        .body(body)
}

async fn patch(fx: &EditFixture, session: &Session, id: &str, offset: u64, bytes: &[u8]) -> Resp {
    fx.app
        .send(patch_req(session, id, offset, bytes.to_vec()))
        .await
}

async fn head(fx: &EditFixture, session: &Session, id: &str) -> Resp {
    fx.app
        .send(
            Req::new(axum::http::Method::HEAD, &url(id))
                .session(session)
                .header("tus-resumable", TUS),
        )
        .await
}

async fn offset_of(fx: &EditFixture, session: &Session, id: &str) -> u64 {
    let resp = head(fx, session, id).await;
    assert_eq!(resp.status, StatusCode::OK);
    resp.header("upload-offset")
        .expect("Upload-Offset")
        .parse()
        .expect("número")
}

async fn status(fx: &EditFixture, session: &Session, id: &str) -> Value {
    let resp = fx.app.send(Req::get(&url(id)).session(session)).await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    resp.json()
}

async fn finish(fx: &EditFixture, session: &Session, id: &str, policy: &str) -> Resp {
    fx.app
        .send(
            Req::post(&format!("{}/finish", url(id)))
                .session(session)
                .json(json!({ "policy": policy })),
        )
        .await
}

async fn terminate(fx: &EditFixture, session: &Session, id: &str) -> Resp {
    fx.app
        .send(
            Req::delete(&url(id))
                .session(session)
                .header("tus-resumable", TUS),
        )
        .await
}

/// Envía `data` en trozos de `chunk` bytes y comprueba cada respuesta.
async fn send_all(fx: &EditFixture, session: &Session, id: &str, data: &[u8], chunk: usize) {
    let mut offset = 0;
    for part in data.chunks(chunk) {
        let resp = patch(fx, session, id, offset as u64, part).await;
        assert_eq!(resp.status, StatusCode::NO_CONTENT, "{}", resp.text());
        offset += part.len();
        assert_eq!(
            resp.header("upload-offset"),
            Some(offset.to_string().as_str())
        );
        assert_eq!(resp.header("tus-resumable"), Some(TUS));
    }
}

async fn rows(fx: &EditFixture) -> Vec<UploadRow> {
    uploads_db::for_share(&fx.app.state.db, &fx.peliculas)
        .await
        .expect("consulta")
}

async fn history(fx: &EditFixture, session: &Session, query: &str) -> Value {
    let resp = fx
        .app
        .send(Req::get(&format!("/api/v1/me/upload-history{query}")).session(session))
        .await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    resp.json()
}

/// `(ruta, resultado)` del historial, de la más reciente a la más antigua.
async fn results(fx: &EditFixture, session: &Session) -> Vec<(String, String)> {
    let page = history(fx, session, "").await;
    let text = |value: &Value| value.as_str().expect("texto").to_owned();
    page["entries"]
        .as_array()
        .expect("entradas")
        .iter()
        .map(|entry| (text(&entry["path"]), text(&entry["result"])))
        .collect()
}

fn pair(path: &str, result: &str) -> (String, String) {
    (path.to_owned(), result.to_owned())
}

/// Nombres presentes en `peliculas/.discodrilo/uploads`.
fn staging_names(fx: &EditFixture) -> Vec<String> {
    match std::fs::read_dir(fx.disk(".discodrilo/uploads")) {
        Ok(items) => {
            let mut names: Vec<String> = items
                .map(|i| {
                    i.expect("entrada")
                        .file_name()
                        .into_string()
                        .expect("utf-8")
                })
                .collect();
            names.sort();
            names
        }
        Err(_) => Vec::new(),
    }
}

fn staging_len(fx: &EditFixture, name: &str) -> u64 {
    std::fs::metadata(fx.disk(&format!(".discodrilo/uploads/{name}")))
        .expect("staging")
        .len()
}

/// Bytes pseudoaleatorios deterministas.
fn data(len: usize, seed: u32) -> Vec<u8> {
    let mut state = seed.wrapping_mul(2_654_435_761).wrapping_add(1);
    (0..len)
        .map(|_| {
            state ^= state << 13;
            state ^= state >> 17;
            state ^= state << 5;
            (state >> 24) as u8
        })
        .collect()
}

fn sha256(bytes: &[u8]) -> Vec<u8> {
    Sha256::digest(bytes).to_vec()
}

/// Cuerpo que entrega `first` y después falla (conexión cortada).
fn cut_body(first: Vec<u8>) -> Body {
    Body::from_stream(futures_util::stream::iter(vec![
        Ok(Bytes::from(first)),
        Err(io::Error::other("conexión cortada")),
    ]))
}

// --- Protocolo ------------------------------------------------------------------------

#[tokio::test]
async fn options_and_tus_version_are_enforced() {
    let fx = EditFixture::new().await;
    let resp = fx
        .app
        .send(Req::new(axum::http::Method::OPTIONS, "/api/v1/uploads"))
        .await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT, "{}", resp.text());
    assert_eq!(resp.header("tus-resumable"), Some(TUS));
    assert_eq!(resp.header("tus-version"), Some(TUS));
    assert_eq!(resp.header("tus-extension"), Some("creation,termination"));

    let id = create_ok(&fx, &fx.editor, "a.txt", "fail", 3).await;
    let without = |req: Req| req.session(&fx.editor);
    for req in [
        without(Req::post("/api/v1/uploads"))
            .header("upload-length", "3")
            .header("upload-metadata", &metadata(&fx.peliculas, "b.txt", "fail")),
        without(Req::new(axum::http::Method::HEAD, &url(&id))),
        without(Req::patch(&url(&id)))
            .header("content-type", OFFSET_STREAM)
            .header("upload-offset", "0")
            .body(b"abc".to_vec()),
        without(Req::delete(&url(&id))),
        without(Req::delete(&url(&id))).header("tus-resumable", "0.2.2"),
    ] {
        let method = format!("{:?}", req.uri());
        let resp = fx.app.send(req).await;
        assert_eq!(resp.status, StatusCode::PRECONDITION_FAILED, "{method}");
        assert_eq!(resp.header("tus-version"), Some(TUS));
        assert_eq!(resp.header("tus-resumable"), Some(TUS));
    }
    let resp = fx
        .app
        .send(without(Req::post("/api/v1/uploads")).header("tus-resumable", "2.0.0"))
        .await;
    fx.app
        .assert_error(&resp, StatusCode::PRECONDITION_FAILED, "INVALID_INPUT");
    // Nada cambió por las peticiones rechazadas.
    assert_eq!(rows(&fx).await.len(), 1);
    assert_eq!(offset_of(&fx, &fx.editor, &id).await, 0);
    // El estado en JSON no es una petición tus: no exige la cabecera.
    assert_eq!(status(&fx, &fx.editor, &id).await["state"], "receiving");

    // Sin sesión: 401; sin CSRF: 403.
    let resp = fx
        .app
        .send(
            Req::post("/api/v1/uploads")
                .header("tus-resumable", TUS)
                .header("upload-length", "1"),
        )
        .await;
    fx.app
        .assert_error(&resp, StatusCode::UNAUTHORIZED, "UNAUTHENTICATED");
    let resp = fx
        .app
        .send(
            Req::post("/api/v1/uploads")
                .cookie(&fx.editor.token)
                .header("tus-resumable", TUS)
                .header("upload-length", "1")
                .header("upload-metadata", &metadata(&fx.peliculas, "c.txt", "fail")),
        )
        .await;
    fx.app
        .assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");
}

#[tokio::test]
async fn head_returns_the_metadata_and_post_can_stand_in_for_other_methods() {
    let fx = EditFixture::new().await;
    let id = create_ok(&fx, &fx.editor, "docs/añ o.txt", "rename", 6).await;
    let resp = head(&fx, &fx.editor, &id).await;
    let expected = format!(
        "share_id {},path {},policy {}",
        b64(&fx.peliculas),
        b64("docs/añ o.txt"),
        b64("rename")
    );
    assert_eq!(resp.header("upload-metadata"), Some(expected.as_str()));

    let post = |method: Option<&str>| {
        let req = Req::post(&url(&id))
            .session(&fx.editor)
            .header("tus-resumable", TUS);
        match method {
            Some(method) => req.header("x-http-method-override", method),
            None => req,
        }
    };
    // Sin la cabecera, o con otro método, no hace nada.
    for method in [None, Some("PUT")] {
        let resp = fx.app.send(post(method)).await;
        assert_eq!(resp.status, StatusCode::METHOD_NOT_ALLOWED);
    }
    let resp = fx
        .app
        .send(
            post(Some("PATCH"))
                .header("content-type", OFFSET_STREAM)
                .header("upload-offset", "0")
                .body(b"abc".to_vec()),
        )
        .await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT, "{}", resp.text());
    assert_eq!(resp.header("upload-offset"), Some("3"));
    let resp = fx.app.send(post(Some("HEAD"))).await;
    assert_eq!(resp.status, StatusCode::OK);
    assert_eq!(resp.header("upload-offset"), Some("3"));
    // El CSRF se exige igual que en `DELETE`.
    let resp = fx
        .app
        .send(
            Req::post(&url(&id))
                .cookie(&fx.editor.token)
                .header("tus-resumable", TUS)
                .header("x-http-method-override", "DELETE"),
        )
        .await;
    fx.app
        .assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");
    let resp = fx.app.send(post(Some("DELETE"))).await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT, "{}", resp.text());
    assert!(rows(&fx).await.is_empty());
}

#[tokio::test]
async fn setup_required_before_the_first_admin() {
    let app = common::TestApp::new().await;
    let resp = app
        .send(
            Req::post("/api/v1/uploads")
                .header("tus-resumable", TUS)
                .header("upload-length", "1"),
        )
        .await;
    app.assert_error(&resp, StatusCode::CONFLICT, "SETUP_REQUIRED");
}

#[tokio::test]
async fn chunked_upload_keeps_the_content_and_hides_the_final_name() {
    let fx = EditFixture::new().await;
    fx.put("docs/otro.txt", b"otro");
    let content = data(20 * MIB + 7, 1);
    let length = content.len() as u64;
    let id = create_ok(&fx, &fx.editor, "docs/película.mkv", "fail", length).await;

    let resp = head(&fx, &fx.editor, &id).await;
    assert_eq!(resp.status, StatusCode::OK);
    assert_eq!(resp.header("upload-offset"), Some("0"));
    assert_eq!(
        resp.header("upload-length"),
        Some(length.to_string().as_str())
    );
    assert_eq!(resp.header("cache-control"), Some("no-store"));
    assert_eq!(resp.header("tus-resumable"), Some(TUS));
    assert_eq!(
        status(&fx, &fx.editor, &id).await,
        json!({
            "id": id,
            "share_id": fx.peliculas,
            "path": "docs/película.mkv",
            "length": length,
            "offset": 0,
            "state": "receiving",
            "policy": "fail",
            "final_path": null,
            "conflict": null,
        })
    );

    // Todos los trozos menos el último: el archivo no aparece con su nombre final.
    let chunk = 8 * MIB;
    let (head_part, last) = content.split_at(content.len() - 7);
    send_all(&fx, &fx.editor, &id, head_part, chunk).await;
    assert_eq!(
        offset_of(&fx, &fx.editor, &id).await,
        head_part.len() as u64
    );
    assert!(!fx.disk("docs/película.mkv").exists());
    let listing = fx
        .app
        .send(Req::get(&common::share_url(&fx.peliculas, "entries", "docs")).session(&fx.editor))
        .await;
    let names: Vec<_> = listing.json()["entries"]
        .as_array()
        .expect("entries")
        .iter()
        .map(|e| e["name"].as_str().expect("nombre").to_owned())
        .collect();
    assert_eq!(names, ["otro.txt"]);
    let staged = staging_names(&fx);
    assert_eq!(staged.len(), 1);
    assert_ne!(staged[0], id, "el nombre de staging no es el id público");
    assert_eq!(staging_len(&fx, &staged[0]), head_part.len() as u64);

    let resp = patch(&fx, &fx.editor, &id, head_part.len() as u64, last).await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT, "{}", resp.text());
    assert_eq!(
        resp.header("upload-offset"),
        Some(length.to_string().as_str())
    );
    assert!(resp.body.is_empty());
    assert_eq!(sha256(&fx.read("docs/película.mkv")), sha256(&content));
    assert!(
        staging_names(&fx).is_empty(),
        "el staging se publicó con rename"
    );
    let body = status(&fx, &fx.editor, &id).await;
    assert_eq!(body["state"], "completed");
    assert_eq!(body["offset"], length);
    assert_eq!(body["final_path"], "docs/película.mkv");
    assert_eq!(body["conflict"], Value::Null);
    let resp = head(&fx, &fx.editor, &id).await;
    assert_eq!(
        resp.header("upload-offset"),
        Some(length.to_string().as_str())
    );

    // Completada: no admite más datos.
    let resp = patch(&fx, &fx.editor, &id, length, b"").await;
    fx.app.assert_error(&resp, StatusCode::CONFLICT, "CONFLICT");
}

#[tokio::test]
async fn offsets_content_type_and_length_are_validated() {
    let fx = EditFixture::new().await;
    let id = create_ok(&fx, &fx.editor, "a.bin", "fail", 10).await;
    let staged = staging_names(&fx).remove(0);

    let resp = patch(&fx, &fx.editor, &id, 3, b"abc").await;
    fx.app.assert_error(&resp, StatusCode::CONFLICT, "CONFLICT");
    assert_eq!(resp.header("tus-resumable"), Some(TUS));

    let resp = fx
        .app
        .send(
            Req::patch(&url(&id))
                .session(&fx.editor)
                .header("tus-resumable", TUS)
                .header("content-type", "application/octet-stream")
                .header("upload-offset", "0")
                .body(b"abc".to_vec()),
        )
        .await;
    fx.app
        .assert_error(&resp, StatusCode::UNSUPPORTED_MEDIA_TYPE, "INVALID_INPUT");
    let resp = fx
        .app
        .send(
            Req::patch(&url(&id))
                .session(&fx.editor)
                .header("tus-resumable", TUS)
                .header("content-type", OFFSET_STREAM)
                .body(b"abc".to_vec()),
        )
        .await;
    fx.app
        .assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");

    // Content-Length mayor que lo que falta: se rechaza sin leer.
    let resp = fx
        .app
        .send(patch_req(&fx.editor, &id, 0, vec![1u8; 11]).header("content-length", "11"))
        .await;
    fx.app
        .assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
    // Sin Content-Length, el exceso se detecta al leer y se descarta todo.
    let resp = patch(&fx, &fx.editor, &id, 0, &[2u8; 11]).await;
    fx.app
        .assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
    assert_eq!(offset_of(&fx, &fx.editor, &id).await, 0);
    assert_eq!(staging_len(&fx, &staged), 0);

    send_all(&fx, &fx.editor, &id, b"0123456789", 4).await;
    assert_eq!(fx.read("a.bin"), b"0123456789");
}

#[tokio::test]
async fn a_cut_patch_is_discarded_and_the_upload_resumes() {
    let fx = EditFixture::new().await;
    let content = data(3 * MIB, 2);
    let id = create_ok(&fx, &fx.editor, "corte.bin", "fail", content.len() as u64).await;
    let staged = staging_names(&fx).remove(0);
    send_all(&fx, &fx.editor, &id, &content[..MIB], MIB).await;

    // El cuerpo entrega medio MiB y la conexión se corta.
    let resp = fx
        .app
        .send(patch_req(
            &fx.editor,
            &id,
            MIB as u64,
            cut_body(content[MIB..MIB + MIB / 2].to_vec()),
        ))
        .await;
    // 408: reintentable desde el offset confirmado.
    fx.app
        .assert_error(&resp, StatusCode::REQUEST_TIMEOUT, "TRANSFER_INTERRUPTED");
    assert_eq!(offset_of(&fx, &fx.editor, &id).await, MIB as u64);
    assert_eq!(staging_len(&fx, &staged), MIB as u64, "staging truncado");

    // Se reanuda desde el offset confirmado y el resultado es idéntico.
    let resp = patch(&fx, &fx.editor, &id, MIB as u64, &content[MIB..]).await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT, "{}", resp.text());
    assert_eq!(sha256(&fx.read("corte.bin")), sha256(&content));
}

#[tokio::test]
async fn zero_length_uploads_publish_on_create() {
    let fx = EditFixture::new().await;
    let id = create_ok(&fx, &fx.editor, "vacío/nada.txt", "fail", 0).await;
    assert_eq!(fx.read("vacío/nada.txt"), b"");
    let body = status(&fx, &fx.editor, &id).await;
    assert_eq!(body["state"], "completed");
    assert_eq!(body["final_path"], "vacío/nada.txt");
    assert!(staging_names(&fx).is_empty());

    // Con conflicto: se crea igual y queda en `conflict`.
    let id = create_ok(&fx, &fx.editor, "vacío/nada.txt", "fail", 0).await;
    let body = status(&fx, &fx.editor, &id).await;
    assert_eq!(body["state"], "conflict");
    assert_eq!(body["conflict"], "exists");
    let resp = finish(&fx, &fx.editor, &id, "rename").await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    assert_eq!(resp.json()["final_path"], "vacío/nada (1).txt");
}

#[tokio::test]
async fn missing_parents_are_created_and_folders_merged() {
    let fx = EditFixture::new().await;
    fx.put("Fotos/vieja.jpg", b"vieja");
    for (path, bytes) in [
        ("Fotos/2024/nueva.jpg", b"nueva".as_slice()),
        ("Fotos/suelta.jpg", b"suelta"),
        ("Otra/sub/a.txt", b"a"),
    ] {
        let id = create_ok(&fx, &fx.editor, path, "fail", bytes.len() as u64).await;
        send_all(&fx, &fx.editor, &id, bytes, 3).await;
    }
    assert_eq!(fx.read("Fotos/vieja.jpg"), b"vieja");
    assert_eq!(fx.read("Fotos/2024/nueva.jpg"), b"nueva");
    assert_eq!(fx.read("Fotos/suelta.jpg"), b"suelta");
    assert_eq!(fx.read("Otra/sub/a.txt"), b"a");
}

// --- Conflictos al publicar --------------------------------------------------------------

#[tokio::test]
async fn a_new_conflict_is_decided_with_finish() {
    let fx = EditFixture::new().await;
    let id = create_ok(&fx, &fx.editor, "docs/x.txt", "fail", 5).await;
    send_all(&fx, &fx.editor, &id, b"nu", 2).await;
    // Sin completar no se puede publicar.
    let resp = finish(&fx, &fx.editor, &id, "rename").await;
    fx.app.assert_error(&resp, StatusCode::CONFLICT, "CONFLICT");
    // Aparece un archivo con el mismo nombre durante la transferencia.
    fx.put("docs/x.txt", b"viejo");
    let resp = patch(&fx, &fx.editor, &id, 2, b"evo").await;
    assert_eq!(
        resp.status,
        StatusCode::NO_CONTENT,
        "conflicto: 204 igualmente"
    );
    assert_eq!(resp.header("upload-offset"), Some("5"));
    let body = status(&fx, &fx.editor, &id).await;
    assert_eq!(body["state"], "conflict");
    assert_eq!(body["conflict"], "exists");
    assert_eq!(body["final_path"], Value::Null);
    assert_eq!(fx.read("docs/x.txt"), b"viejo");
    assert_eq!(staging_names(&fx).len(), 1, "el staging se conserva");

    // En conflicto no se admiten más datos.
    let resp = patch(&fx, &fx.editor, &id, 5, b"").await;
    fx.app.assert_error(&resp, StatusCode::CONFLICT, "CONFLICT");
    // `fail` sigue en conflicto.
    let resp = finish(&fx, &fx.editor, &id, "fail").await;
    fx.app.assert_error(&resp, StatusCode::CONFLICT, "CONFLICT");
    assert_eq!(status(&fx, &fx.editor, &id).await["conflict"], "exists");
    for bad in [
        json!({ "policy": "skip" }),
        json!({ "policy": "x" }),
        json!({}),
    ] {
        let resp = fx
            .app
            .send(
                Req::post(&format!("{}/finish", url(&id)))
                    .session(&fx.editor)
                    .json(bad),
            )
            .await;
        fx.app
            .assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
    }

    let resp = finish(&fx, &fx.editor, &id, "rename").await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    let body = resp.json();
    assert_eq!(body["state"], "completed");
    assert_eq!(body["policy"], "rename");
    assert_eq!(body["path"], "docs/x.txt");
    assert_eq!(body["final_path"], "docs/x (1).txt");
    assert_eq!(body["conflict"], Value::Null);
    assert_eq!(fx.read("docs/x (1).txt"), b"nuevo");
    assert_eq!(fx.read("docs/x.txt"), b"viejo");
    // Idempotente.
    let again = finish(&fx, &fx.editor, &id, "replace").await;
    assert_eq!(again.status, StatusCode::OK);
    assert_eq!(again.json(), body);
    assert_eq!(fx.read("docs/x.txt"), b"viejo");

    // Reemplazar: rename atómico sobre el archivo, sin papelera.
    let id = create_ok(&fx, &fx.editor, "docs/x.txt", "fail", 4).await;
    send_all(&fx, &fx.editor, &id, b"otra", 4).await;
    assert_eq!(status(&fx, &fx.editor, &id).await["state"], "conflict");
    let resp = finish(&fx, &fx.editor, &id, "replace").await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    assert_eq!(resp.json()["final_path"], "docs/x.txt");
    assert_eq!(fx.read("docs/x.txt"), b"otra");
    assert!(fx.trash_dir_names().is_empty());
    assert!(staging_names(&fx).is_empty());

    // Con `replace` desde el principio no hay conflicto.
    let id = create_ok(&fx, &fx.editor, "docs/x.txt", "replace", 3).await;
    send_all(&fx, &fx.editor, &id, b"3ra", 3).await;
    assert_eq!(status(&fx, &fx.editor, &id).await["state"], "completed");
    assert_eq!(fx.read("docs/x.txt"), b"3ra");
}

#[tokio::test]
async fn folders_and_occupied_parents_are_never_replaced() {
    let fx = EditFixture::new().await;
    fx.put("carpeta/dentro.txt", b"dentro");
    fx.put("archivo.txt", b"soy un archivo");

    let id = create_ok(&fx, &fx.editor, "carpeta", "replace", 3).await;
    send_all(&fx, &fx.editor, &id, b"abc", 3).await;
    let body = status(&fx, &fx.editor, &id).await;
    assert_eq!(body["state"], "conflict");
    assert_eq!(body["conflict"], "is_directory");
    assert_eq!(fx.read("carpeta/dentro.txt"), b"dentro");
    let resp = finish(&fx, &fx.editor, &id, "replace").await;
    fx.app.assert_error(&resp, StatusCode::CONFLICT, "CONFLICT");
    let resp = finish(&fx, &fx.editor, &id, "rename").await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    assert_eq!(resp.json()["final_path"], "carpeta (1)");
    assert_eq!(fx.read("carpeta (1)"), b"abc");

    let id = create_ok(&fx, &fx.editor, "archivo.txt/b.txt", "rename", 1).await;
    send_all(&fx, &fx.editor, &id, b"b", 1).await;
    let body = status(&fx, &fx.editor, &id).await;
    assert_eq!(body["state"], "conflict");
    assert_eq!(body["conflict"], "parent_occupied");
    let resp = finish(&fx, &fx.editor, &id, "rename").await;
    fx.app.assert_error(&resp, StatusCode::CONFLICT, "CONFLICT");
    assert_eq!(fx.read("archivo.txt"), b"soy un archivo");
    // Quitado el obstáculo, `finish` publica sin retransmitir.
    std::fs::remove_file(fx.disk("archivo.txt")).expect("borra");
    let resp = finish(&fx, &fx.editor, &id, "fail").await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    assert_eq!(fx.read("archivo.txt/b.txt"), b"b");

    // Ningún nombre libre cabe en 255 bytes.
    let long = format!("{}.txt", "x".repeat(251));
    fx.put(&long, b"x");
    let id = create_ok(&fx, &fx.editor, &long, "rename", 1).await;
    send_all(&fx, &fx.editor, &id, b"y", 1).await;
    assert_eq!(
        status(&fx, &fx.editor, &id).await["conflict"],
        "name_too_long"
    );
}

// --- Validación de la creación -----------------------------------------------------------

#[tokio::test]
async fn excluded_hidden_and_malformed_targets_are_rejected() {
    let fx = EditFixture::new().await;
    for path in [
        ".DS_Store",
        "Fotos/Thumbs.db",
        "THUMBS.DB",
        "desktop.ini",
        "Fotos/._foto.jpg",
        "._carpeta/a.jpg",
        ".oculto/a.txt",
        "a/.env",
        ".discodrilo/uploads/x",
        "pagefile.sys",
        "$Recycle.Bin/a.txt",
        "../fuera.txt",
        "a/../../fuera.txt",
        "/etc/passwd",
        r"..\..\fuera.txt",
        r"a\b.txt",
        "a//b.txt",
        "a/",
        "",
        "   /a.txt",
    ] {
        let resp = create(&fx, &fx.editor, path, "fail", 1).await;
        fx.app
            .assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
        assert_eq!(resp.header("tus-resumable"), Some(TUS));
    }

    let base = || {
        Req::post("/api/v1/uploads")
            .session(&fx.editor)
            .header("tus-resumable", TUS)
    };
    let good = metadata(&fx.peliculas, "a.txt", "fail");
    for req in [
        base().header("upload-metadata", &good),
        base()
            .header("upload-length", "-1")
            .header("upload-metadata", &good),
        base()
            .header("upload-length", "abc")
            .header("upload-metadata", &good),
        base()
            .header("upload-defer-length", "1")
            .header("upload-metadata", &good),
        base().header("upload-length", "1"),
        base()
            .header("upload-length", "1")
            .header("upload-metadata", &metadata(&fx.peliculas, "a.txt", "skip")),
        base()
            .header("upload-length", "1")
            .header("upload-metadata", "share_id %%%"),
    ] {
        let resp = fx.app.send(req).await;
        fx.app
            .assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
    }
    assert!(rows(&fx).await.is_empty());
    assert!(staging_names(&fx).is_empty());
}

#[tokio::test]
async fn only_editors_can_upload() {
    let fx = EditFixture::new().await;
    let resp = create(&fx, &fx.viewer, "a.txt", "fail", 1).await;
    fx.app
        .assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");
    let resp = create(&fx, &fx.outsider, "a.txt", "fail", 1).await;
    fx.app
        .assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");
    // Share inexistente: 404; share sin acceso para un editor de otro: 403.
    let resp = fx
        .app
        .send(create_req(&fx.editor, "no-existe", "a.txt", "fail", 1))
        .await;
    fx.app
        .assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
    let resp = fx
        .app
        .send(create_req(&fx.editor, &fx.archivos, "a.txt", "fail", 1))
        .await;
    fx.app
        .assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");
    for session in [&fx.viewer, &fx.outsider] {
        let resp = fx
            .post(session, "upload-plan", json!({ "files": [] }))
            .await;
        fx.app
            .assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");
    }
    // El admin sube a cualquier share.
    let resp = fx
        .app
        .send(create_req(&fx.admin, &fx.archivos, "a.txt", "fail", 0))
        .await;
    assert_eq!(resp.status, StatusCode::CREATED, "{}", resp.text());
    assert!(fx.app.shares_dir().join("archivos/a.txt").exists());
    assert!(rows(&fx).await.is_empty());
}

#[tokio::test]
async fn uploads_are_private_to_their_creator() {
    let fx = EditFixture::new().await;
    let id = create_ok(&fx, &fx.editor, "a.txt", "fail", 3).await;
    send_all(&fx, &fx.editor, &id, b"ab", 2).await;
    for session in [&fx.editor2, &fx.admin] {
        let resp = head(&fx, session, &id).await;
        assert_eq!(resp.status, StatusCode::NOT_FOUND);
        let resp = fx.app.send(Req::get(&url(&id)).session(session)).await;
        fx.app
            .assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
        let resp = patch(&fx, session, &id, 2, b"c").await;
        fx.app
            .assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
        let resp = finish(&fx, session, &id, "rename").await;
        fx.app
            .assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
        let resp = terminate(&fx, session, &id).await;
        fx.app
            .assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
    }
    let resp = head(&fx, &fx.editor, "no-existe").await;
    assert_eq!(resp.status, StatusCode::NOT_FOUND);
    assert_eq!(offset_of(&fx, &fx.editor, &id).await, 2);
}

#[tokio::test]
async fn revoked_permission_stops_the_upload_but_the_creator_can_cancel() {
    let fx = EditFixture::new().await;
    let id = create_ok(&fx, &fx.editor, "a.txt", "fail", 4).await;
    send_all(&fx, &fx.editor, &id, b"ab", 2).await;
    let resp = fx
        .app
        .send(
            Req::put(&format!(
                "/api/v1/admin/users/{}/permissions",
                fx.editor.user_id
            ))
            .session(&fx.admin)
            .json(json!({ "permissions": [{ "share_id": fx.peliculas, "level": "view" }] })),
        )
        .await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT, "{}", resp.text());

    let resp = patch(&fx, &fx.editor, &id, 2, b"cd").await;
    fx.app
        .assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");
    assert_eq!(staging_names(&fx).len(), 1, "el staging se conserva");
    assert_eq!(offset_of(&fx, &fx.editor, &id).await, 2);
    let resp = finish(&fx, &fx.editor, &id, "fail").await;
    fx.app.assert_error(&resp, StatusCode::CONFLICT, "CONFLICT");

    let resp = terminate(&fx, &fx.editor, &id).await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT, "{}", resp.text());
    assert_eq!(resp.header("tus-resumable"), Some(TUS));
    assert!(staging_names(&fx).is_empty());
    assert!(rows(&fx).await.is_empty());
    assert!(!fx.disk("a.txt").exists());
    let resp = head(&fx, &fx.editor, &id).await;
    assert_eq!(resp.status, StatusCode::NOT_FOUND);
    let resp = terminate(&fx, &fx.editor, &id).await;
    fx.app
        .assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
}

/// Al publicar cuentan los permisos de ese momento, no los de cuando empezó el
/// último `PATCH` (ADR 0026 §3).
#[tokio::test]
async fn permission_revoked_during_the_last_patch_prevents_publishing() {
    let fx = EditFixture::new().await;
    // Un editor pierde su permiso; un admin deja de serlo (y no tiene permisos).
    fx.app
        .create_user(&fx.admin, "segundo", ADMIN_PASSWORD, "admin", json!([]))
        .await;
    let demoted = fx.app.login_ok("segundo", ADMIN_PASSWORD).await;
    let permissions = format!("/api/v1/admin/users/{}/permissions", fx.editor.user_id);
    let cases = [
        (
            &fx.editor,
            "editor.txt",
            Req::put(&permissions).json(json!({ "permissions": [] })),
        ),
        (
            &demoted,
            "admin.txt",
            Req::patch(&format!("/api/v1/admin/users/{}", demoted.user_id))
                .json(json!({ "role": "user" })),
        ),
    ];
    for (session, path, revoke) in cases {
        let id = create_ok(&fx, session, path, "fail", 6).await;
        let (tx, rx) = tokio::sync::mpsc::channel::<Result<Bytes, io::Error>>(4);
        let body = Body::from_stream(futures_util::stream::unfold(rx, |mut rx| async move {
            rx.recv().await.map(|item| (item, rx))
        }));
        let last = fx.app.send(patch_req(session, &id, 0, body));
        let revoked = async {
            tx.send(Ok(Bytes::from_static(b"abc")))
                .await
                .expect("envía");
            // Cuando el servidor lee el primer trozo, ya autorizó la petición.
            while tx.capacity() < tx.max_capacity() {
                tokio::time::sleep(std::time::Duration::from_millis(10)).await;
            }
            let resp = fx.app.send(revoke.session(&fx.admin)).await;
            assert!(resp.status.is_success(), "{}", resp.text());
            tx.send(Ok(Bytes::from_static(b"def")))
                .await
                .expect("envía");
            drop(tx);
        };
        let (last, ()) = tokio::join!(last, revoked);
        fx.app
            .assert_error(&last, StatusCode::FORBIDDEN, "FORBIDDEN");
        assert!(!fx.disk(path).exists(), "{path}");
    }
    assert_eq!(staging_names(&fx).len(), 2, "el staging se conserva");
}

#[tokio::test]
async fn read_only_shares_reject_uploads_even_for_admin() {
    let fx = EditFixture::new().await;
    let id = create_ok(&fx, &fx.editor, "a.txt", "fail", 4).await;
    send_all(&fx, &fx.editor, &id, b"ab", 2).await;
    let peliculas = fx.peliculas.clone();
    fx.app.mark_read_only(&peliculas);

    for session in [&fx.editor, &fx.admin] {
        let resp = create(&fx, session, "b.txt", "fail", 1).await;
        fx.app
            .assert_error(&resp, StatusCode::FORBIDDEN, "SHARE_READ_ONLY");
        let resp = fx
            .post(session, "upload-plan", json!({ "files": [] }))
            .await;
        fx.app
            .assert_error(&resp, StatusCode::FORBIDDEN, "SHARE_READ_ONLY");
    }
    let resp = patch(&fx, &fx.editor, &id, 2, b"cd").await;
    fx.app
        .assert_error(&resp, StatusCode::FORBIDDEN, "SHARE_READ_ONLY");
    // No se puede borrar el staging de un montaje de solo lectura.
    let resp = terminate(&fx, &fx.editor, &id).await;
    fx.app
        .assert_error(&resp, StatusCode::FORBIDDEN, "SHARE_READ_ONLY");
    assert_eq!(offset_of(&fx, &fx.editor, &id).await, 2);
    assert_eq!(staging_names(&fx).len(), 1);
    // Tampoco la limpieza de 24 h la toca.
    fx.app.advance(Duration::hours(25));
    maintenance::run_once(&fx.app.state).await;
    assert_eq!(rows(&fx).await.len(), 1);
    assert_eq!(staging_names(&fx).len(), 1);
}

/// `statvfs` solo existe en Unix; en Windows el espacio libre es desconocido y no
/// se comprueba al crear.
#[cfg(unix)]
#[tokio::test]
async fn uploads_larger_than_the_free_space_are_rejected() {
    let fx = EditFixture::new().await;
    let resp = create(&fx, &fx.editor, "enorme.bin", "fail", i64::MAX as u64).await;
    fx.app.assert_error(
        &resp,
        StatusCode::INSUFFICIENT_STORAGE,
        "INSUFFICIENT_STORAGE",
    );
    assert!(rows(&fx).await.is_empty());
    let plan = fx
        .post(
            &fx.editor,
            "upload-plan",
            json!({ "files": [{ "path": "a", "size": 1 }] }),
        )
        .await;
    assert!(plan.json()["free_space"].as_u64().is_some());
}

// --- Concurrencia -------------------------------------------------------------------------

#[tokio::test]
async fn a_concurrent_patch_on_the_same_upload_conflicts() {
    let fx = EditFixture::new().await;
    let id = create_ok(&fx, &fx.editor, "a.txt", "fail", 6).await;
    let (tx, rx) = tokio::sync::mpsc::channel::<Result<Bytes, io::Error>>(4);
    let body = Body::from_stream(futures_util::stream::unfold(rx, |mut rx| async move {
        rx.recv().await.map(|item| (item, rx))
    }));
    let first = fx.app.send(patch_req(&fx.editor, &id, 0, body));
    let second = async {
        tx.send(Ok(Bytes::from_static(b"abc")))
            .await
            .expect("envía");
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        let resp = patch(&fx, &fx.editor, &id, 0, b"xyz").await;
        tx.send(Ok(Bytes::from_static(b"def")))
            .await
            .expect("envía");
        drop(tx);
        resp
    };
    let (first, second) = tokio::join!(first, second);
    assert_eq!(first.status, StatusCode::NO_CONTENT, "{}", first.text());
    // 423 Locked: tus-js-client lo reintenta.
    fx.app
        .assert_error(&second, StatusCode::LOCKED, "UPLOAD_LOCKED");
    assert_eq!(fx.read("a.txt"), b"abcdef");
}

/// El cliente envía el último byte y se va sin esperar la respuesta: hyper cancela
/// el handler, pero la recepción y la publicación siguen en su tarea.
#[tokio::test]
async fn the_last_patch_publishes_even_if_the_client_leaves() {
    let fx = EditFixture::new().await;
    let content = data(2 * MIB, 7);
    let id = create_ok(&fx, &fx.editor, "final.bin", "fail", content.len() as u64).await;
    let ended = Arc::new(tokio::sync::Notify::new());
    let body = {
        let ended = ended.clone();
        let first =
            futures_util::stream::iter(vec![Ok::<_, io::Error>(Bytes::from(content.clone()))]);
        // Al entregar el fin del cuerpo, avisa: la petición se abandona justo ahí.
        let end = futures_util::stream::poll_fn(move |_| {
            ended.notify_one();
            Poll::Ready(None)
        });
        Body::from_stream(first.chain(end))
    };
    tokio::select! {
        resp = fx.app.send(patch_req(&fx.editor, &id, 0, body)) => {
            panic!("la petición no debía terminar antes de abandonarla: {}", resp.status)
        }
        () = ended.notified() => {}
    }
    let mut state = Value::Null;
    for _ in 0..400 {
        state = status(&fx, &fx.editor, &id).await;
        if state["state"] == "completed" {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(25)).await;
    }
    assert_eq!(state["state"], "completed", "{state}");
    assert_eq!(state["final_path"], "final.bin");
    assert_eq!(sha256(&fx.read("final.bin")), sha256(&content));
    assert!(staging_names(&fx).is_empty());
}

/// Una publicación cortada entre el `rename` y la anotación queda en `committing`
/// sin staging: `finish` la da por completada (mismo criterio que al arrancar).
#[tokio::test]
async fn finish_completes_a_commit_interrupted_after_the_rename() {
    let fx = EditFixture::new().await;
    fx.put("docs/hecho.txt", b"publicado");
    let committing = row(&fx, "c1", "docs/hecho.txt", UploadState::Committing, 9, 9);
    assert!(uploads_db::insert(&fx.app.state.db, &committing)
        .await
        .expect("inserta"));
    let resp = finish(&fx, &fx.editor, "c1", "fail").await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    let body = resp.json();
    assert_eq!(body["state"], "completed");
    assert_eq!(body["final_path"], "docs/hecho.txt");
    assert_eq!(fx.read("docs/hecho.txt"), b"publicado");
    // Idempotente.
    let resp = finish(&fx, &fx.editor, "c1", "fail").await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
}

/// Una subida a un elemento del sistema de Windows empezada antes de reservar esos
/// nombres no se publica, pero sigue pudiéndose cancelar.
#[tokio::test]
async fn an_old_upload_to_a_windows_system_name_can_only_be_cancelled() {
    let fx = EditFixture::new().await;
    fx.put(".discodrilo/uploads/st-v1", b"viejo");
    let old = row(&fx, "v1", "pagefile.sys", UploadState::Receiving, 5, 5);
    assert!(uploads_db::insert(&fx.app.state.db, &old)
        .await
        .expect("inserta"));
    let resp = finish(&fx, &fx.editor, "v1", "rename").await;
    fx.app
        .assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
    assert_eq!(status(&fx, &fx.editor, "v1").await["state"], "receiving");
    let resp = terminate(&fx, &fx.editor, "v1").await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT, "{}", resp.text());
    assert!(!fx.disk("pagefile.sys").exists());
}

#[tokio::test]
async fn each_user_has_a_cap_of_unfinished_uploads() {
    let fx = EditFixture::new().await;
    let cap = discodrilo::uploads::MAX_ACTIVE_UPLOADS_PER_USER;
    // Filas directas (rápido); los estados sin completar cuentan todos.
    let states = [
        UploadState::Receiving,
        UploadState::Committing,
        UploadState::Conflict,
        UploadState::Terminating,
    ];
    for n in 0..cap - 1 {
        let state = states[(n % 4) as usize];
        let r = row(&fx, &format!("u{n}"), &format!("lote/{n}.bin"), state, 1, 0);
        assert!(uploads_db::insert(&fx.app.state.db, &r)
            .await
            .expect("inserta"));
    }
    // Las completadas no cuentan.
    let done = row(&fx, "hecha", "hecha.bin", UploadState::Completed, 1, 1);
    assert!(uploads_db::insert(&fx.app.state.db, &done)
        .await
        .expect("inserta"));
    let last = create_ok(&fx, &fx.editor, "ultima.bin", "fail", 1).await;
    let resp = create(&fx, &fx.editor, "otra.bin", "fail", 1).await;
    fx.app
        .assert_error(&resp, StatusCode::CONFLICT, "TOO_MANY_UPLOADS");
    // El cupo es por usuario.
    create_ok(&fx, &fx.editor2, "de-otro.bin", "fail", 1).await;
    // Al terminar una, vuelve a haber sitio.
    send_all(&fx, &fx.editor, &last, b"x", 1).await;
    create_ok(&fx, &fx.editor, "otra.bin", "fail", 1).await;
}

#[tokio::test]
async fn two_active_uploads_to_the_same_target_conflict() {
    let fx = EditFixture::new().await;
    let first = create_ok(&fx, &fx.editor, "docs/a.txt", "fail", 2).await;
    for session in [&fx.editor, &fx.editor2] {
        let resp = create(&fx, session, "docs/a.txt", "replace", 2).await;
        fx.app.assert_error(&resp, StatusCode::CONFLICT, "CONFLICT");
    }
    assert_eq!(staging_names(&fx).len(), 1);
    let resp = terminate(&fx, &fx.editor, &first).await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT);
    let second = create_ok(&fx, &fx.editor2, "docs/a.txt", "fail", 2).await;
    send_all(&fx, &fx.editor2, &second, b"ok", 2).await;
    // Una subida completada no ocupa el destino.
    let third = create_ok(&fx, &fx.editor, "docs/a.txt", "replace", 1).await;
    send_all(&fx, &fx.editor, &third, b"!", 1).await;
    assert_eq!(fx.read("docs/a.txt"), b"!");
    // Borrar una completada solo olvida el registro.
    let resp = terminate(&fx, &fx.editor, &third).await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT);
    assert_eq!(fx.read("docs/a.txt"), b"!");
}

// --- Plan de subida -----------------------------------------------------------------------

#[tokio::test]
async fn upload_plan_reports_every_status_in_order() {
    let fx = EditFixture::new().await;
    fx.put("docs/a.txt", b"a");
    fx.mkdir("docs/carpeta");
    fx.put("archivo", b"x");
    create_ok(&fx, &fx.editor2, "docs/en curso.txt", "fail", 9).await;
    let files = json!([
        { "path": "nuevo/b.txt", "size": 10 },
        { "path": "docs/a.txt", "size": 20 },
        { "path": "docs/carpeta", "size": 400 },
        { "path": "archivo/x.txt", "size": 800 },
        { "path": "fotos/Thumbs.db", "size": 1600 },
        { "path": "._x", "size": 1600 },
        { "path": "../x", "size": 1600 },
        { "path": r"a\b.txt", "size": 1600 },
        { "path": ".oculto/x", "size": 1600 },
        { "path": "$RECYCLE.BIN/x", "size": 1600 },
        { "path": "docs/en curso.txt", "size": 1600 },
        { "path": "docs/nuevo.txt", "size": 40 },
    ]);
    let resp = fx
        .post(&fx.editor, "upload-plan", json!({ "files": files }))
        .await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    let body = resp.json();
    let got: Vec<(String, String)> = body["files"]
        .as_array()
        .expect("files")
        .iter()
        .map(|f| {
            (
                f["path"].as_str().expect("path").to_owned(),
                f["status"].as_str().expect("status").to_owned(),
            )
        })
        .collect();
    let expected = [
        ("nuevo/b.txt", "ok"),
        ("docs/a.txt", "exists"),
        ("docs/carpeta", "blocked"),
        ("archivo/x.txt", "blocked"),
        ("fotos/Thumbs.db", "excluded"),
        ("._x", "excluded"),
        ("../x", "invalid"),
        (r"a\b.txt", "invalid"),
        (".oculto/x", "invalid"),
        ("$RECYCLE.BIN/x", "invalid"),
        ("docs/en curso.txt", "in_progress"),
        ("docs/nuevo.txt", "ok"),
    ];
    assert_eq!(
        got,
        expected
            .iter()
            .map(|(p, s)| ((*p).to_owned(), (*s).to_owned()))
            .collect::<Vec<_>>()
    );
    // Del que ya está se dice cuánto ocupa y de cuándo es; de los demás, nada.
    let existing = &body["files"][1]["existing"];
    assert_eq!(existing["size"], 1);
    assert!(existing["modified"].as_str().expect("fecha").ends_with('Z'));
    for (index, file) in body["files"].as_array().expect("files").iter().enumerate() {
        assert!(index == 1 || file["existing"].is_null(), "{file}");
    }
    assert_eq!(body["total_size"], 70);
    assert!(body.get("free_space").is_some());
    #[cfg(not(unix))]
    assert_eq!(body["free_space"], Value::Null);
    // El plan no crea nada.
    assert!(!fx.disk("nuevo").exists());

    // Límite de 10000 entradas.
    let many: Vec<Value> = (0..10_000)
        .map(|i| json!({ "path": format!("lote/{i}.txt"), "size": 1 }))
        .collect();
    let resp = fx
        .post(&fx.editor, "upload-plan", json!({ "files": many }))
        .await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    assert_eq!(resp.json()["total_size"], 10_000);
    let too_many: Vec<Value> = (0..10_001)
        .map(|i| json!({ "path": format!("{i}"), "size": 1 }))
        .collect();
    let resp = fx
        .post(&fx.editor, "upload-plan", json!({ "files": too_many }))
        .await;
    fx.app
        .assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
    for bad in [
        json!({}),
        json!({ "files": [{ "path": "a" }] }),
        json!({ "files": [{ "path": "a", "size": -1 }] }),
        json!({ "files": [], "extra": 1 }),
    ] {
        let resp = fx.post(&fx.editor, "upload-plan", bad).await;
        fx.app
            .assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
    }
    let resp = fx
        .app
        .send(
            Req::post("/api/v1/shares/no-existe/upload-plan")
                .session(&fx.editor)
                .json(json!({ "files": [] })),
        )
        .await;
    fx.app
        .assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
}

// --- Historial -------------------------------------------------------------------------------

#[tokio::test]
async fn finished_uploads_stay_in_the_history_of_their_creator() {
    let fx = EditFixture::new().await;
    fx.put("ocupado.txt", b"previo");
    let step = Duration::seconds(1);

    let done = create_ok(&fx, &fx.editor, "docs/hecha.txt", "fail", 4).await;
    assert!(
        results(&fx, &fx.editor).await.is_empty(),
        "en curso no consta"
    );
    send_all(&fx, &fx.editor, &done, b"abcd", 2).await;
    fx.app.advance(step);
    let renamed = create_ok(&fx, &fx.editor, "ocupado.txt", "rename", 1).await;
    send_all(&fx, &fx.editor, &renamed, b"x", 1).await;
    fx.app.advance(step);
    // Un conflicto sigue pendiente: consta al decidirlo o cancelarlo.
    let conflict = create_ok(&fx, &fx.editor, "ocupado.txt", "fail", 1).await;
    patch(&fx, &fx.editor, &conflict, 0, b"y").await;
    assert_eq!(results(&fx, &fx.editor).await.len(), 2);
    terminate(&fx, &fx.editor, &conflict).await;

    let expected = [
        pair("ocupado.txt", "cancelled"),
        pair("ocupado (1).txt", "completed"),
        pair("docs/hecha.txt", "completed"),
    ];
    assert_eq!(results(&fx, &fx.editor).await, expected);
    let page = history(&fx, &fx.editor, "").await;
    assert_eq!(page["next_cursor"], Value::Null);
    let entry = &page["entries"][2];
    assert_eq!(entry["id"], done);
    assert_eq!(entry["share_id"], fx.peliculas);
    assert_eq!(entry["length"], 4);
    assert_eq!(entry["finished_at"], discodrilo::db::timestamp(T0));

    // Terminar el registro de una publicada (tus) no la quita del historial, y
    // tampoco la limpieza de las 24 h ni reiniciar.
    let resp = terminate(&fx, &fx.editor, &done).await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT);
    fx.app.advance(Duration::hours(25));
    maintenance::run_once(&fx.app.state).await;
    assert!(rows(&fx).await.is_empty());
    let app = fx.app.restart().await;
    let fx = EditFixture { app, ..fx };
    assert_eq!(results(&fx, &fx.editor).await, expected);
}

#[tokio::test]
async fn the_history_is_paged_private_and_clearable() {
    let fx = EditFixture::new().await;
    for name in ["1.txt", "2.txt", "3.txt"] {
        create_ok(&fx, &fx.editor, name, "fail", 0).await;
        fx.app.advance(Duration::seconds(1));
    }
    let running = create_ok(&fx, &fx.editor, "4.txt", "fail", 2).await;

    let first = history(&fx, &fx.editor, "?limit=2").await;
    assert_eq!(first["entries"][0]["path"], "3.txt");
    assert_eq!(first["entries"][1]["path"], "2.txt");
    let cursor = first["next_cursor"].as_str().expect("cursor");
    let second = history(&fx, &fx.editor, &format!("?limit=2&cursor={cursor}")).await;
    assert_eq!(second["entries"].as_array().expect("entradas").len(), 1);
    assert_eq!(second["entries"][0]["path"], "1.txt");
    assert_eq!(second["next_cursor"], Value::Null);

    let url = "/api/v1/me/upload-history";
    for query in [
        "?limit=0",
        "?limit=201",
        "?limit=x",
        "?cursor=%21",
        "?cursor=YQ",
    ] {
        let resp = fx
            .app
            .send(Req::get(&format!("{url}{query}")).session(&fx.editor))
            .await;
        fx.app
            .assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
    }

    // Ni el admin ve o borra el de otro usuario; sin sesión, 401.
    assert!(results(&fx, &fx.admin).await.is_empty());
    let resp = fx.app.send(Req::delete(url).session(&fx.admin)).await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT);
    assert_eq!(results(&fx, &fx.editor).await.len(), 3);
    let resp = fx.app.send(Req::get(url)).await;
    fx.app
        .assert_error(&resp, StatusCode::UNAUTHORIZED, "UNAUTHENTICATED");

    // Borrar exige CSRF y solo vacía el historial.
    let resp = fx.app.send(Req::delete(url).cookie(&fx.editor.token)).await;
    fx.app
        .assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");
    let resp = fx.app.send(Req::delete(url).session(&fx.editor)).await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT);
    assert!(results(&fx, &fx.editor).await.is_empty());
    assert!(fx.disk("1.txt").exists());
    assert_eq!(
        status(&fx, &fx.editor, &running).await["state"],
        "receiving"
    );
}

// --- Subidas sin terminar ---------------------------------------------------------------------

async fn unfinished(fx: &EditFixture, session: &Session) -> Vec<Value> {
    let resp = fx
        .app
        .send(Req::get("/api/v1/me/uploads").session(session))
        .await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    resp.json()["uploads"].as_array().expect("subidas").clone()
}

#[tokio::test]
async fn unfinished_uploads_are_listed_only_to_their_creator() {
    let fx = EditFixture::new().await;
    fx.put("ocupado.txt", b"previo");

    let half = create_ok(&fx, &fx.editor, "docs/a medias.bin", "rename", 4).await;
    send_all(&fx, &fx.editor, &half, b"ab", 2).await;
    fx.app.advance(Duration::seconds(1));
    let conflict = create_ok(&fx, &fx.editor, "ocupado.txt", "fail", 1).await;
    patch(&fx, &fx.editor, &conflict, 0, b"y").await;
    let other = create_ok(&fx, &fx.editor2, "de otro.bin", "fail", 4).await;
    // Las completadas y las canceladas no salen.
    create_ok(&fx, &fx.editor, "vacia.txt", "fail", 0).await;
    let cancelled = create_ok(&fx, &fx.editor, "cancelada.bin", "fail", 4).await;
    terminate(&fx, &fx.editor, &cancelled).await;

    let mine = unfinished(&fx, &fx.editor).await;
    assert_eq!(mine.len(), 2);
    assert_eq!(
        mine[0],
        json!({
            "id": half,
            "share_id": fx.peliculas,
            "path": "docs/a medias.bin",
            "length": 4,
            "offset": 2,
            "state": "receiving",
            "policy": "rename",
            "final_path": null,
            "conflict": null,
            "active": true,
            "expires_at": discodrilo::db::timestamp(T0 + Duration::hours(24)),
        })
    );
    assert_eq!(mine[1]["id"], conflict);
    assert_eq!(mine[1]["state"], "conflict");
    assert_eq!(mine[1]["conflict"], "exists");
    assert_eq!(mine[1]["active"], false, "espera una decisión");

    // Tampoco el admin ve las de los demás.
    let theirs = unfinished(&fx, &fx.editor2).await;
    assert_eq!(theirs.len(), 1);
    assert_eq!(theirs[0]["id"], other);
    assert!(unfinished(&fx, &fx.admin).await.is_empty());
    let resp = fx.app.send(Req::get("/api/v1/me/uploads")).await;
    fx.app
        .assert_error(&resp, StatusCode::UNAUTHORIZED, "UNAUTHENTICATED");
}

#[tokio::test]
async fn an_unfinished_upload_is_active_only_while_it_is_being_sent() {
    let fx = EditFixture::new().await;
    let id = create_ok(&fx, &fx.editor, "a.bin", "fail", 4).await;
    assert_eq!(unfinished(&fx, &fx.editor).await[0]["active"], true);
    fx.app.advance(Duration::seconds(3));
    assert_eq!(unfinished(&fx, &fx.editor).await[0]["active"], false);

    // Un `PATCH` lento no anota actividad hasta que termina.
    let guard = fx.app.state.upload_locks.try_lock(&id).expect("libre");
    assert_eq!(unfinished(&fx, &fx.editor).await[0]["active"], true);
    drop(guard);
    assert_eq!(unfinished(&fx, &fx.editor).await[0]["active"], false);
}

#[tokio::test]
async fn an_unfinished_upload_continues_from_another_session() {
    let fx = EditFixture::new().await;
    let id = create_ok(&fx, &fx.editor, "docs/a.bin", "fail", 4).await;
    send_all(&fx, &fx.editor, &id, b"ab", 2).await;

    let elsewhere = fx.app.login_ok(EDITOR, USER_PASSWORD).await;
    let listed = unfinished(&fx, &elsewhere).await;
    assert_eq!(listed[0]["id"], id);
    assert_eq!(listed[0]["offset"], 2);
    let resp = patch(&fx, &elsewhere, &id, 2, b"cd").await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT, "{}", resp.text());
    assert_eq!(
        std::fs::read(fx.disk("docs/a.bin")).expect("publicado"),
        b"abcd"
    );
    assert!(unfinished(&fx, &fx.editor).await.is_empty());
}

#[tokio::test]
async fn a_revoked_user_still_sees_and_cancels_their_unfinished_uploads() {
    let fx = EditFixture::new().await;
    let id = create_ok(&fx, &fx.editor, "a.bin", "fail", 4).await;
    let resp = fx
        .app
        .send(
            Req::put(&format!(
                "/api/v1/admin/users/{}/permissions",
                fx.editor.user_id
            ))
            .session(&fx.admin)
            .json(json!({ "permissions": [] })),
        )
        .await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT, "{}", resp.text());
    assert_eq!(unfinished(&fx, &fx.editor).await[0]["id"], id);
    let resp = terminate(&fx, &fx.editor, &id).await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT, "{}", resp.text());
    assert!(unfinished(&fx, &fx.editor).await.is_empty());
}

// --- Limpieza a las 24 h --------------------------------------------------------------------

#[tokio::test]
async fn idle_uploads_expire_after_24_hours() {
    let fx = EditFixture::new().await;
    let idle = create_ok(&fx, &fx.editor, "inactiva.bin", "fail", 4).await;
    send_all(&fx, &fx.editor, &idle, b"ab", 2).await;
    let done = create_ok(&fx, &fx.editor, "hecha.txt", "fail", 2).await;
    send_all(&fx, &fx.editor, &done, b"ok", 2).await;
    let active = create_ok(&fx, &fx.editor, "activa.bin", "fail", 4).await;

    fx.app.advance(Duration::hours(23));
    send_all(&fx, &fx.editor, &active, b"a", 1).await;
    maintenance::run_once(&fx.app.state).await;
    assert_eq!(rows(&fx).await.len(), 3, "23 h: todo sigue");
    assert_eq!(staging_names(&fx).len(), 2);

    fx.app.advance(Duration::hours(2));
    maintenance::run_once(&fx.app.state).await;
    let left: Vec<String> = rows(&fx).await.into_iter().map(|r| r.id).collect();
    assert_eq!(left, std::slice::from_ref(&active));
    assert_eq!(
        staging_names(&fx).len(),
        1,
        "staging de la inactiva borrado"
    );
    assert_eq!(fx.read("hecha.txt"), b"ok", "lo publicado no se toca");
    assert_eq!(
        head(&fx, &fx.editor, &idle).await.status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        head(&fx, &fx.editor, &done).await.status,
        StatusCode::NOT_FOUND
    );
    // Otra hora, para que el historial no dependa del desempate por id.
    fx.app.advance(Duration::minutes(1));
    let resp = patch(&fx, &fx.editor, &active, 1, b"bcd").await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT);
    assert_eq!(fx.read("activa.bin"), b"abcd");
    assert_eq!(
        results(&fx, &fx.editor).await,
        [
            pair("activa.bin", "completed"),
            pair("inactiva.bin", "abandoned"),
            pair("hecha.txt", "completed"),
        ]
    );
}

/// Si el share ya no está montado, la limpieza olvida las filas caducadas sin
/// tocar el disco; las que no han caducado se conservan.
#[tokio::test]
async fn expired_uploads_of_an_absent_share_are_forgotten() {
    let fx = EditFixture::new().await;
    let idle = create_ok(&fx, &fx.editor, "inactiva.bin", "fail", 4).await;
    fx.app.advance(Duration::hours(23));
    let fresh = create_ok(&fx, &fx.editor, "reciente.bin", "fail", 4).await;
    fx.app.advance(Duration::hours(2));
    let app = fx
        .app
        .restart_with(|shares| {
            // En Windows una tarea del estado anterior puede tener aún abierto el
            // share un instante: se reintenta antes de dar la prueba por fallida.
            let share = shares.join("peliculas");
            let mut attempt = 0;
            while let Err(error) = std::fs::remove_dir_all(&share) {
                attempt += 1;
                assert!(attempt < 50, "quita el share: {error}");
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
        })
        .await;
    let fx = EditFixture { app, ..fx };
    maintenance::run_once(&fx.app.state).await;
    let left: Vec<String> = rows(&fx).await.into_iter().map(|r| r.id).collect();
    assert_eq!(left, [fresh]);
    assert_ne!(left[0], idle);
    assert_eq!(
        results(&fx, &fx.editor).await,
        [pair("inactiva.bin", "abandoned")]
    );
}

#[tokio::test]
async fn leftovers_without_a_row_are_removed_after_24_hours() {
    let fx = EditFixture::new().await;
    let id = create_ok(&fx, &fx.editor, "a.bin", "fail", 4).await;
    let staged = staging_names(&fx).remove(0);
    let old = fx.put(".discodrilo/uploads/viejo", b"resto");
    let recent = fx.put(".discodrilo/uploads/reciente", b"resto");
    let set_mtime = |path: &std::path::Path, at: time::OffsetDateTime| {
        std::fs::File::options()
            .write(true)
            .open(path)
            .expect("abre")
            .set_modified(std::time::SystemTime::from(at))
            .expect("mtime");
    };
    set_mtime(&old, T0 - Duration::hours(25));
    set_mtime(&recent, T0 - Duration::hours(1));
    // También el staging registrado es «viejo»: no se toca porque tiene fila.
    set_mtime(
        &fx.disk(&format!(".discodrilo/uploads/{staged}")),
        T0 - Duration::days(3),
    );
    maintenance::run_once(&fx.app.state).await;
    let mut expected = vec!["reciente".to_owned(), staged.clone()];
    expected.sort();
    assert_eq!(staging_names(&fx), expected);
    assert_eq!(offset_of(&fx, &fx.editor, &id).await, 0);
}

// --- Conciliación al arrancar -------------------------------------------------------------

fn row(
    fx: &EditFixture,
    id: &str,
    target: &str,
    state: UploadState,
    length: u64,
    offset: u64,
) -> UploadRow {
    UploadRow {
        id: id.to_owned(),
        user_id: fx.editor.user_id.clone(),
        share_id: fx.peliculas.clone(),
        target_path: target.to_owned(),
        staging_name: format!("st-{id}"),
        length,
        offset,
        policy: Policy::Fail,
        state,
        created_at: "2026-12-06T12:00:00.000Z".to_owned(),
        last_activity_at: "2026-12-06T12:00:00.000Z".to_owned(),
        expires_at: "2026-12-07T12:00:00.000Z".to_owned(),
        final_path: None,
        conflict: (state == UploadState::Conflict).then_some(ConflictReason::Exists),
    }
}

#[tokio::test]
async fn startup_reconciles_every_intermediate_state() {
    let fx = EditFixture::new().await;
    let db = &fx.app.state.db;
    let stage = |id: &str, bytes: &[u8]| fx.put(&format!(".discodrilo/uploads/st-{id}"), bytes);
    // receiving con bytes sin confirmar → se recortan.
    stage("r1", b"0123456789extra");
    // receiving con staging más corto → baja el offset.
    stage("r2", b"0123");
    // receiving sin staging → fila borrada.
    // committing sin staging y con destino → completed.
    fx.put("docs/r4.txt", b"publicado");
    // committing con staging → receiving completa; acepta `finish`.
    stage("r5", b"cinco");
    // terminating → termina el borrado.
    stage("r6", b"seis");
    // conflict con staging → sigue en conflicto.
    stage("r7", b"siete");
    fx.put("docs/r7.txt", b"ocupado");
    // completed → no se toca.
    for r in [
        row(&fx, "r1", "docs/r1.txt", UploadState::Receiving, 20, 10),
        row(&fx, "r2", "docs/r2.txt", UploadState::Receiving, 20, 10),
        row(&fx, "r3", "docs/r3.txt", UploadState::Receiving, 20, 10),
        row(&fx, "r4", "docs/r4.txt", UploadState::Committing, 9, 9),
        row(&fx, "r5", "docs/r5.txt", UploadState::Committing, 5, 5),
        row(&fx, "r6", "docs/r6.txt", UploadState::Terminating, 9, 4),
        row(&fx, "r7", "docs/r7.txt", UploadState::Conflict, 5, 5),
        row(&fx, "r8", "docs/r8.txt", UploadState::Completed, 1, 1),
    ] {
        assert!(uploads_db::insert(db, &r).await.expect("inserta"));
    }

    let app = fx.app.restart().await;
    let fx = EditFixture { app, ..fx };
    let states: Vec<(String, UploadState, u64, Option<String>)> = rows(&fx)
        .await
        .into_iter()
        .map(|r| (r.id, r.state, r.offset, r.final_path))
        .collect();
    assert_eq!(
        states,
        [
            ("r1".to_owned(), UploadState::Receiving, 10, None),
            ("r2".to_owned(), UploadState::Receiving, 4, None),
            (
                "r4".to_owned(),
                UploadState::Completed,
                9,
                Some("docs/r4.txt".to_owned())
            ),
            ("r5".to_owned(), UploadState::Receiving, 5, None),
            ("r7".to_owned(), UploadState::Conflict, 5, None),
            ("r8".to_owned(), UploadState::Completed, 1, None),
        ]
    );
    assert_eq!(staging_names(&fx), ["st-r1", "st-r2", "st-r5", "st-r7"]);
    assert_eq!(fx.read(".discodrilo/uploads/st-r1"), b"0123456789");
    assert_eq!(fx.read("docs/r4.txt"), b"publicado");
    let mut recorded = results(&fx, &fx.editor).await;
    recorded.sort();
    assert_eq!(
        recorded,
        [
            pair("docs/r3.txt", "abandoned"),
            pair("docs/r4.txt", "completed"),
            pair("docs/r6.txt", "cancelled"),
        ]
    );

    // Se reanuda donde dice el servidor y se publica.
    assert_eq!(offset_of(&fx, &fx.editor, "r2").await, 4);
    let resp = patch(&fx, &fx.editor, "r1", 10, b"ABCDEFGHIJ").await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT, "{}", resp.text());
    assert_eq!(fx.read("docs/r1.txt"), b"0123456789ABCDEFGHIJ");
    let resp = finish(&fx, &fx.editor, "r5", "fail").await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    assert_eq!(fx.read("docs/r5.txt"), b"cinco");
    assert_eq!(status(&fx, &fx.editor, "r7").await["conflict"], "exists");
    let resp = finish(&fx, &fx.editor, "r7", "rename").await;
    assert_eq!(resp.json()["final_path"], "docs/r7 (1).txt");
}

#[tokio::test]
async fn reconciliation_waits_when_the_staging_dir_is_missing() {
    // Punto de montaje vacío (disco sin montar): hay subidas pendientes pero no
    // existe `.discodrilo/uploads`. No se borra nada.
    let fx = EditFixture::new().await;
    for r in [
        row(&fx, "r1", "a.txt", UploadState::Receiving, 9, 4),
        row(&fx, "r2", "b.txt", UploadState::Terminating, 9, 4),
    ] {
        uploads_db::insert(&fx.app.state.db, &r)
            .await
            .expect("inserta");
    }
    let app = fx.app.restart().await;
    let fx = EditFixture { app, ..fx };
    let states: Vec<UploadState> = rows(&fx).await.into_iter().map(|r| r.state).collect();
    assert_eq!(states, [UploadState::Receiving, UploadState::Terminating]);
    assert!(
        !fx.disk(".discodrilo").exists(),
        "no crea la carpeta interna"
    );
}

#[tokio::test]
async fn reconciliation_skips_read_only_shares() {
    let fx = EditFixture::new().await;
    fx.put(".discodrilo/uploads/st-r1", b"0123456789extra");
    uploads_db::insert(
        &fx.app.state.db,
        &row(&fx, "r1", "a.txt", UploadState::Receiving, 20, 10),
    )
    .await
    .expect("inserta");
    let peliculas = fx.peliculas.clone();
    fx.app.mark_read_only(&peliculas);
    discodrilo::uploads::reconcile(&fx.app.state).await;
    assert_eq!(fx.read(".discodrilo/uploads/st-r1"), b"0123456789extra");
}

#[cfg(target_os = "linux")]
mod linux {
    use super::*;
    use std::os::unix::fs::symlink;

    #[tokio::test]
    async fn symlinks_in_the_target_path_are_not_followed() {
        let fx = EditFixture::new().await;
        let outside = tempfile::tempdir().expect("fuera");
        fx.mkdir("real");
        symlink(outside.path(), fx.disk("fuera")).expect("symlink");
        symlink("real", fx.disk("atajo")).expect("symlink");
        fx.put("real/a.txt", b"a");
        symlink("a.txt", fx.disk("real/enlace.txt")).expect("symlink");
        symlink("a.txt", fx.disk("real/enlace2.txt")).expect("symlink");

        for target in ["fuera/x.txt", "atajo/x.txt"] {
            let id = create_ok(&fx, &fx.editor, target, "rename", 1).await;
            send_all(&fx, &fx.editor, &id, b"x", 1).await;
            let body = status(&fx, &fx.editor, &id).await;
            assert_eq!(body["state"], "conflict", "{target}");
            assert_eq!(body["conflict"], "parent_occupied", "{target}");
        }
        let id = create_ok(&fx, &fx.editor, "real/enlace.txt", "replace", 1).await;
        send_all(&fx, &fx.editor, &id, b"y", 1).await;
        assert_eq!(
            status(&fx, &fx.editor, &id).await["conflict"],
            "is_directory"
        );
        assert!(std::fs::symlink_metadata(fx.disk("real/enlace.txt"))
            .expect("enlace")
            .file_type()
            .is_symlink());
        assert_eq!(fx.read("real/a.txt"), b"a");
        assert_eq!(std::fs::read_dir(outside.path()).expect("lee").count(), 0);
        assert!(!fx.disk("real/x.txt").exists());

        let resp = fx
            .post(
                &fx.editor,
                "upload-plan",
                json!({ "files": [
                    { "path": "fuera/otro.txt", "size": 1 },
                    { "path": "real/enlace2.txt", "size": 1 },
                    { "path": "fuera/x.txt", "size": 1 },
                ] }),
            )
            .await;
        let statuses: Vec<_> = resp.json()["files"]
            .as_array()
            .expect("files")
            .iter()
            .map(|f| f["status"].as_str().expect("status").to_owned())
            .collect();
        // Los destinos con una subida activa (aunque esté en conflicto) se marcan
        // `in_progress` antes de mirar el disco.
        assert_eq!(statuses, ["blocked", "blocked", "in_progress"]);
    }

    /// Los archivos publicados son del usuario del proceso (PUID/PGID tras
    /// `privileges`) y respetan su `UMASK`.
    #[tokio::test]
    async fn published_files_belong_to_the_process_user() {
        use std::os::unix::fs::MetadataExt;
        let fx = EditFixture::new().await;
        let id = create_ok(&fx, &fx.editor, "nueva/a.txt", "fail", 1).await;
        send_all(&fx, &fx.editor, &id, b"a", 1).await;
        let file = std::fs::metadata(fx.disk("nueva/a.txt")).expect("archivo");
        let dir = std::fs::metadata(fx.disk("nueva")).expect("carpeta");
        let me = std::fs::metadata(fx.disk("")).expect("share");
        assert_eq!((file.uid(), file.gid()), (me.uid(), me.gid()));
        assert_eq!((dir.uid(), dir.gid()), (me.uid(), me.gid()));
        // Con el umask habitual (022/002) los demás pueden leer.
        assert_ne!(
            file.mode() & 0o004,
            0,
            "legible por otros: {:o}",
            file.mode()
        );
    }
}
