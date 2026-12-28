//! Fase 3: crear carpetas, renombrar, mover y borrado definitivo directo (RF-7,
//! ADR 0025), con la matriz de permisos de todos los endpoints de gestión y
//! papelera (ADR 0014) y montajes `ro` (también para el admin).

mod common;

use axum::http::{Method, StatusCode};
use common::{EditFixture, Req, Session};
use serde_json::{json, Value};

/// Una petición de cada endpoint de gestión y papelera, y si es solo de admin.
fn mutation_requests(share_id: &str, entry_id: &str) -> Vec<(Req, bool)> {
    let base = format!("/api/v1/shares/{share_id}");
    vec![
        (
            Req::post(&format!("{base}/folders")).json(json!({ "path": "", "name": "nueva" })),
            false,
        ),
        (
            Req::post(&format!("{base}/rename"))
                .json(json!({ "path": "a.txt", "new_name": "b.txt" })),
            false,
        ),
        (
            Req::post(&format!("{base}/move"))
                .json(json!({ "paths": ["a.txt"], "destination": "dir" })),
            false,
        ),
        (
            Req::post(&format!("{base}/trash")).json(json!({ "paths": ["a.txt"] })),
            false,
        ),
        (Req::get(&format!("{base}/trash")), false),
        (
            Req::post(&format!("{base}/trash/{entry_id}/restore")),
            false,
        ),
        (
            Req::post(&format!("{base}/purge")).json(json!({ "paths": ["a.txt"] })),
            true,
        ),
        (Req::delete(&format!("{base}/trash/{entry_id}")), true),
        (Req::delete(&format!("{base}/trash")), true),
    ]
}

fn label(req: &Req) -> String {
    req.uri().to_owned()
}

#[tokio::test]
async fn permission_matrix_on_every_management_endpoint() {
    let fx = EditFixture::new().await;
    fx.put("a.txt", b"a");
    fx.mkdir("dir");
    let app = &fx.app;

    // Sin sesión: 401.
    for (req, _) in mutation_requests(&fx.peliculas, "x") {
        let uri = label(&req);
        let resp = app.send(req).await;
        assert_eq!(resp.status, StatusCode::UNAUTHORIZED, "{uri}");
        app.assert_error(&resp, StatusCode::UNAUTHORIZED, "UNAUTHENTICATED");
    }
    // Sin cabecera CSRF (solo cookie): 403 en todas las mutaciones.
    for (req, _) in mutation_requests(&fx.peliculas, "x") {
        let uri = label(&req);
        let resp = app.send(req.cookie(&fx.editor.token)).await;
        if resp.status == StatusCode::OK {
            continue; // GET /trash: lectura sin CSRF.
        }
        app.assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");
        assert!(resp.text().contains("CSRF"), "{uri}: {}", resp.text());
    }
    // Sin acceso al share: 403.
    for (req, _) in mutation_requests(&fx.peliculas, "x") {
        let uri = label(&req);
        let resp = app.send(req.session(&fx.outsider)).await;
        assert_eq!(resp.status, StatusCode::FORBIDDEN, "{uri}");
        app.assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");
    }
    // `ver` no puede modificar ni ver la papelera: 403.
    for (req, _) in mutation_requests(&fx.peliculas, "x") {
        let resp = app.send(req.session(&fx.viewer)).await;
        app.assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");
    }
    // `editar` en otro share: 403.
    for (req, _) in mutation_requests(&fx.archivos, "x") {
        let uri = label(&req);
        let resp = app.send(req.session(&fx.editor)).await;
        assert_eq!(resp.status, StatusCode::FORBIDDEN, "{uri}");
    }
    // Share inexistente: 404.
    for (req, _) in mutation_requests("no-existe", "x") {
        let uri = label(&req);
        let resp = app.send(req.session(&fx.admin)).await;
        assert_eq!(resp.status, StatusCode::NOT_FOUND, "{uri}");
        app.assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
    }
    // Endpoints solo de admin: 403 para `editar`.
    for (req, admin_only) in mutation_requests(&fx.peliculas, "x") {
        if !admin_only {
            continue;
        }
        let uri = label(&req);
        let resp = app.send(req.session(&fx.editor)).await;
        assert_eq!(resp.status, StatusCode::FORBIDDEN, "{uri}");
        app.assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");
    }
    // Nada ha cambiado en disco.
    assert_eq!(fx.read("a.txt"), b"a");
    assert!(!fx.disk("nueva").exists());
}

#[tokio::test]
async fn read_only_share_rejects_every_mutation_even_for_admin() {
    let fx = EditFixture::new().await;
    fx.put("a.txt", b"a");
    fx.mkdir("dir");
    let id = fx.trash(&fx.editor, &["a.txt"]).await.remove(0);
    let peliculas = fx.peliculas.clone();
    fx.app.mark_read_only(&peliculas);
    for session in [&fx.admin, &fx.editor] {
        for (req, admin_only) in mutation_requests(&fx.peliculas, &id) {
            let uri = label(&req);
            let resp = fx.app.send(req.session(session)).await;
            if admin_only && session.user_id == fx.editor.user_id {
                fx.app
                    .assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");
                continue;
            }
            assert_eq!(resp.status, StatusCode::FORBIDDEN, "{uri}");
            fx.app
                .assert_error(&resp, StatusCode::FORBIDDEN, "SHARE_READ_ONLY");
        }
    }
    // La lectura sigue funcionando y nada cambió.
    let resp = fx
        .app
        .send(Req::get(&format!("{}?path=", fx.url("entries"))).session(&fx.editor))
        .await;
    assert_eq!(resp.status, StatusCode::OK);
    assert_eq!(fx.trash_dir_names().len(), 1);
    assert!(!fx.disk("nueva").exists());
}

fn item_results(resp: &common::Resp) -> Vec<Value> {
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    resp.json()["results"].as_array().expect("results").clone()
}

/// Nombres nuevos inválidos (ADR 0025 §1).
fn invalid_names() -> Vec<String> {
    vec![
        String::new(),
        "   ".into(),
        ".oculta".into(),
        ".discodrilo".into(),
        "a/b".into(),
        r"a\b".into(),
        "a\0b".into(),
        "x".repeat(256),
        // 128 caracteres de 2 bytes: 256 bytes.
        "ñ".repeat(128),
    ]
}

#[tokio::test]
async fn creates_folders() {
    let fx = EditFixture::new().await;
    fx.put("docs/a.txt", b"a");

    let resp = fx
        .post(
            &fx.editor,
            "folders",
            json!({ "path": "docs", "name": "Nueva carpeta" }),
        )
        .await;
    assert_eq!(resp.status, StatusCode::CREATED, "{}", resp.text());
    let body = resp.json();
    assert_eq!(body["path"], "docs/Nueva carpeta");
    assert_eq!(body["name"], "Nueva carpeta");
    assert_eq!(body["kind"], "dir");
    assert!(fx.disk("docs/Nueva carpeta").is_dir());

    // En la raíz, con `path` omitido.
    let resp = fx
        .post(&fx.editor, "folders", json!({ "name": "raiz" }))
        .await;
    assert_eq!(resp.status, StatusCode::CREATED, "{}", resp.text());
    assert_eq!(resp.json()["path"], "raiz");

    // Nombre de 255 bytes: válido.
    let long = "x".repeat(255);
    let resp = fx
        .post(&fx.editor, "folders", json!({ "path": "", "name": long }))
        .await;
    assert_eq!(resp.status, StatusCode::CREATED, "{}", resp.text());

    // Conflictos: carpeta o archivo existentes → 409 sin tocarlos.
    for name in ["Nueva carpeta", "a.txt"] {
        let resp = fx
            .post(
                &fx.editor,
                "folders",
                json!({ "path": "docs", "name": name }),
            )
            .await;
        fx.app.assert_error(&resp, StatusCode::CONFLICT, "CONFLICT");
    }
    assert_eq!(fx.read("docs/a.txt"), b"a");

    for name in invalid_names() {
        let resp = fx
            .post(
                &fx.editor,
                "folders",
                json!({ "path": "docs", "name": name }),
            )
            .await;
        fx.app
            .assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
    }
    // Padre inexistente, oculto o manipulado.
    for (path, status, code) in [
        ("nada", StatusCode::NOT_FOUND, "NOT_FOUND"),
        (".discodrilo", StatusCode::NOT_FOUND, "NOT_FOUND"),
        ("../fuera", StatusCode::BAD_REQUEST, "INVALID_INPUT"),
        ("/docs", StatusCode::BAD_REQUEST, "INVALID_INPUT"),
    ] {
        let resp = fx
            .post(&fx.editor, "folders", json!({ "path": path, "name": "x" }))
            .await;
        fx.app.assert_error(&resp, status, code);
    }
    // Padre que es un archivo.
    let resp = fx
        .post(
            &fx.editor,
            "folders",
            json!({ "path": "docs/a.txt", "name": "x" }),
        )
        .await;
    assert!(resp.status.is_client_error(), "{}", resp.text());

    // Campos desconocidos o JSON inválido → 400.
    let resp = fx
        .post(&fx.editor, "folders", json!({ "name": "x", "otro": 1 }))
        .await;
    fx.app
        .assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
}

#[tokio::test]
async fn renames_without_overwriting() {
    let fx = EditFixture::new().await;
    fx.put("docs/a.txt", b"a");
    fx.put("docs/c.txt", b"c");
    fx.put(r"docs/con\barra.txt", b"barra");

    let resp = fx
        .post(
            &fx.editor,
            "rename",
            json!({ "path": "docs/a.txt", "new_name": "b.txt" }),
        )
        .await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    let body = resp.json();
    assert_eq!(body["path"], "docs/b.txt");
    assert_eq!(body["name"], "b.txt");
    assert_eq!(body["kind"], "file");
    assert_eq!(body["size"], 1);
    assert!(!fx.disk("docs/a.txt").exists());
    assert_eq!(fx.read("docs/b.txt"), b"a");

    // Conflicto: 409 y el existente intacto.
    let resp = fx
        .post(
            &fx.editor,
            "rename",
            json!({ "path": "docs/b.txt", "new_name": "c.txt" }),
        )
        .await;
    fx.app.assert_error(&resp, StatusCode::CONFLICT, "CONFLICT");
    assert_eq!(fx.read("docs/c.txt"), b"c");
    assert_eq!(fx.read("docs/b.txt"), b"a");

    // Solo mayúsculas: se permite.
    let resp = fx
        .post(
            &fx.editor,
            "rename",
            json!({ "path": "docs/b.txt", "new_name": "B.txt" }),
        )
        .await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    assert_eq!(resp.json()["path"], "docs/B.txt");
    let listed: Vec<String> = std::fs::read_dir(fx.disk("docs"))
        .expect("lee")
        .map(|e| e.expect("e").file_name().into_string().expect("utf-8"))
        .collect();
    assert!(listed.contains(&"B.txt".to_owned()), "{listed:?}");
    assert!(!listed.contains(&"b.txt".to_owned()), "{listed:?}");

    // Mismo nombre: no-op correcto.
    let resp = fx
        .post(
            &fx.editor,
            "rename",
            json!({ "path": "docs/c.txt", "new_name": "c.txt" }),
        )
        .await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());

    // Un nombre existente con `\` se puede renombrar (ADR 0016). En Windows `\`
    // es un separador y no puede formar parte de un nombre.
    #[cfg(unix)]
    {
        fx.put(r"docs/conarra.txt", b"barra");
        let resp = fx
            .post(
                &fx.editor,
                "rename",
                json!({ "path": r"docs/conarra.txt", "new_name": "sin barra.txt" }),
            )
            .await;
        assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
        assert_eq!(fx.read("docs/sin barra.txt"), b"barra");
    }

    // Carpetas.
    let resp = fx
        .post(
            &fx.editor,
            "rename",
            json!({ "path": "docs", "new_name": "Documentos" }),
        )
        .await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    assert_eq!(resp.json()["kind"], "dir");
    assert_eq!(fx.read("Documentos/c.txt"), b"c");

    for name in invalid_names() {
        let resp = fx
            .post(
                &fx.editor,
                "rename",
                json!({ "path": "Documentos/c.txt", "new_name": name }),
            )
            .await;
        fx.app
            .assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
    }
    assert_eq!(fx.read("Documentos/c.txt"), b"c");

    for (path, status, code) in [
        ("", StatusCode::BAD_REQUEST, "INVALID_INPUT"),
        ("nada.txt", StatusCode::NOT_FOUND, "NOT_FOUND"),
        (".discodrilo", StatusCode::NOT_FOUND, "NOT_FOUND"),
        ("Documentos/../x", StatusCode::BAD_REQUEST, "INVALID_INPUT"),
    ] {
        let resp = fx
            .post(
                &fx.editor,
                "rename",
                json!({ "path": path, "new_name": "x" }),
            )
            .await;
        fx.app.assert_error(&resp, status, code);
    }
}

async fn move_items(fx: &EditFixture, session: &Session, paths: Value, dest: &str) -> common::Resp {
    fx.post(
        session,
        "move",
        json!({ "paths": paths, "destination": dest }),
    )
    .await
}

#[tokio::test]
async fn moves_with_per_item_results() {
    let fx = EditFixture::new().await;
    fx.put("a.txt", b"a");
    fx.put("conflicto.txt", b"origen");
    fx.put("destino/conflicto.txt", b"destino");
    fx.put("carpeta/sub/b.txt", b"b");
    fx.mkdir("otra");

    let resp = move_items(
        &fx,
        &fx.editor,
        json!([
            "a.txt",
            "nada.txt",
            "conflicto.txt",
            "carpeta",
            "",
            ".discodrilo"
        ]),
        "destino",
    )
    .await;
    let results = item_results(&resp);
    assert_eq!(results.len(), 6);
    let paths: Vec<&str> = results
        .iter()
        .map(|r| r["path"].as_str().expect("path"))
        .collect();
    assert_eq!(
        paths,
        [
            "a.txt",
            "nada.txt",
            "conflicto.txt",
            "carpeta",
            "",
            ".discodrilo"
        ],
        "orden de la petición"
    );
    assert_eq!(results[0]["ok"], true);
    assert_eq!(results[0]["new_path"], "destino/a.txt");
    assert!(results[0]["error"].is_null());
    assert_eq!(results[1]["ok"], false);
    assert!(results[1]["new_path"].is_null());
    assert_eq!(results[1]["error"]["code"], "NOT_FOUND");
    assert!(results[1]["error"]["message"].is_string());
    assert_eq!(results[2]["ok"], false);
    assert_eq!(results[2]["error"]["code"], "CONFLICT");
    assert_eq!(results[3]["ok"], true);
    assert_eq!(results[3]["new_path"], "destino/carpeta");
    assert_eq!(results[4]["error"]["code"], "INVALID_INPUT");
    assert_eq!(results[5]["error"]["code"], "NOT_FOUND");

    assert_eq!(fx.read("destino/a.txt"), b"a");
    assert_eq!(fx.read("destino/carpeta/sub/b.txt"), b"b");
    assert_eq!(fx.read("conflicto.txt"), b"origen");
    assert_eq!(fx.read("destino/conflicto.txt"), b"destino");

    // Una carpeta dentro de sí misma o de un descendiente: 400 por elemento.
    for dest in ["destino/carpeta", "destino/carpeta/sub"] {
        let resp = move_items(&fx, &fx.editor, json!(["destino/carpeta"]), dest).await;
        let results = item_results(&resp);
        assert_eq!(results[0]["ok"], false, "{dest}");
        assert_eq!(results[0]["error"]["code"], "INVALID_INPUT", "{dest}");
    }
    assert!(fx.disk("destino/carpeta/sub/b.txt").exists());

    // A la misma carpeta: correcto y sin cambios.
    let resp = move_items(&fx, &fx.editor, json!(["destino/a.txt"]), "destino").await;
    assert_eq!(item_results(&resp)[0]["new_path"], "destino/a.txt");

    // A la raíz.
    let resp = move_items(&fx, &fx.editor, json!(["destino/a.txt"]), "").await;
    assert_eq!(item_results(&resp)[0]["new_path"], "a.txt");
    assert_eq!(fx.read("a.txt"), b"a");

    // Destino inválido: error de toda la petición.
    for (dest, status, code) in [
        ("a.txt", StatusCode::BAD_REQUEST, "INVALID_INPUT"),
        ("nada", StatusCode::NOT_FOUND, "NOT_FOUND"),
        (".discodrilo", StatusCode::NOT_FOUND, "NOT_FOUND"),
        ("../x", StatusCode::BAD_REQUEST, "INVALID_INPUT"),
    ] {
        let resp = move_items(&fx, &fx.editor, json!(["conflicto.txt"]), dest).await;
        fx.app.assert_error(&resp, status, code);
    }
    // Listas vacías, demasiado largas o con repetidos: 400.
    let many: Vec<String> = (0..1001).map(|i| format!("f{i}")).collect();
    for paths in [json!([]), json!(many), json!(["a.txt", "a.txt"])] {
        let resp = move_items(&fx, &fx.editor, paths, "otra").await;
        fx.app
            .assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
    }
    assert_eq!(fx.read("a.txt"), b"a");
    assert_eq!(fx.read("conflicto.txt"), b"origen");
}

/// `on_conflict: rename` guarda los dos (ADR 0025 §19); sin pedirlo, no.
#[tokio::test]
async fn moves_with_another_name_only_when_asked() {
    let fx = EditFixture::new().await;
    fx.put("a.txt", b"origen");
    fx.put("libre.txt", b"libre");
    fx.put("destino/a.txt", b"destino");
    let body = |on_conflict: &str| {
        json!({
            "paths": ["a.txt", "libre.txt", "nada.txt"],
            "destination": "destino",
            "on_conflict": on_conflict,
        })
    };

    // No se puede pedir que reemplace.
    let resp = fx.post(&fx.editor, "move", body("replace")).await;
    fx.app
        .assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
    assert_eq!(fx.read("a.txt"), b"origen");

    let resp = fx.post(&fx.editor, "move", body("rename")).await;
    let results = item_results(&resp);
    assert_eq!(results[0]["new_path"], "destino/a (1).txt");
    assert_eq!(results[1]["new_path"], "destino/libre.txt");
    assert_eq!(results[2]["error"]["code"], "NOT_FOUND");
    assert_eq!(fx.read("destino/a.txt"), b"destino");
    assert_eq!(fx.read("destino/a (1).txt"), b"origen");
    assert!(!fx.disk("a.txt").exists());

    fx.put("a.txt", b"otro");
    let resp = fx.post(&fx.editor, "move", body("fail")).await;
    assert_eq!(item_results(&resp)[0]["error"]["code"], "CONFLICT");
    assert_eq!(fx.read("a.txt"), b"otro");
}

/// Un disco de Windows montado entero: sus elementos del sistema no se ven, no se
/// tocan ni se pueden suplantar en la raíz; en una subcarpeta son nombres normales.
#[tokio::test]
async fn windows_system_entries_are_hidden_and_reserved_in_the_root() {
    let fx = EditFixture::new().await;
    fx.put("$RECYCLE.BIN/borrado.txt", b"x");
    fx.put("System Volume Information/borrado.dat", b"x");
    fx.put("pagefile.sys", b"x");
    fx.put("suelto.txt", b"suelto");
    fx.put("copia/Config.Msi", b"normal");
    let get = |endpoint: &str| {
        let req = Req::get(&fx.url(endpoint)).session(&fx.admin);
        fx.app.send(req)
    };

    let body = get("entries?path=").await.json();
    assert_eq!(body["total"], 2, "{body}");
    let body = get("search?q=borrado").await.json();
    assert_eq!(body["results"], json!([]));

    // Por ruta directa, con cualquier combinación de mayúsculas: no existen.
    for path in [
        "%24RECYCLE.BIN",
        "%24Recycle.Bin",
        "%24recycle.bin/borrado.txt",
        "PAGEFILE.SYS",
    ] {
        for endpoint in ["entries", "info", "download"] {
            let resp = get(&format!("{endpoint}?path={path}")).await;
            fx.app
                .assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
        }
    }
    let resp = move_items(
        &fx,
        &fx.admin,
        json!(["pagefile.sys", "copia/Config.Msi"]),
        "",
    )
    .await;
    let results = item_results(&resp);
    assert_eq!(results[0]["error"]["code"], "NOT_FOUND");
    assert_eq!(results[1]["error"]["code"], "INVALID_INPUT");
    for endpoint in ["trash", "purge"] {
        let resp = fx
            .post(&fx.admin, endpoint, json!({ "paths": ["$RECYCLE.BIN"] }))
            .await;
        assert_eq!(item_results(&resp)[0]["error"]["code"], "NOT_FOUND");
    }

    // Crear o renombrar en la raíz: rechazado sin dejar nada en el disco.
    for (endpoint, body) in [
        ("folders", json!({ "path": "", "name": "config.msi" })),
        (
            "rename",
            json!({ "path": "suelto.txt", "new_name": "HiberFil.sys" }),
        ),
    ] {
        let resp = fx.post(&fx.editor, endpoint, body).await;
        fx.app
            .assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
        assert!(resp.text().contains("Windows"), "{}", resp.text());
    }
    assert!(!fx.disk("config.msi").exists());
    assert!(!fx.disk("HiberFil.sys").exists());
    assert_eq!(fx.read("suelto.txt"), b"suelto");
    assert_eq!(fx.read("copia/Config.Msi"), b"normal");
    assert_eq!(fx.read("$RECYCLE.BIN/borrado.txt"), b"x");
    assert_eq!(fx.read("pagefile.sys"), b"x");

    // En una subcarpeta.
    let resp = fx
        .post(
            &fx.editor,
            "folders",
            json!({ "path": "copia", "name": "$RECYCLE.BIN" }),
        )
        .await;
    assert_eq!(resp.status, StatusCode::CREATED, "{}", resp.text());
    let body = get("entries?path=copia").await.json();
    assert_eq!(body["total"], 2, "{body}");
}

#[tokio::test]
async fn admin_deletes_permanently() {
    let fx = EditFixture::new().await;
    fx.put("a.txt", b"a");
    fx.put("carpeta/sub/b.txt", b"b");

    let resp = fx
        .post(&fx.editor, "purge", json!({ "paths": ["a.txt"] }))
        .await;
    fx.app
        .assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");
    assert!(fx.disk("a.txt").exists());

    let resp = fx
        .post(
            &fx.admin,
            "purge",
            json!({ "paths": ["a.txt", "carpeta", "nada", ""] }),
        )
        .await;
    let results = item_results(&resp);
    assert_eq!(results[0]["ok"], true);
    assert!(results[0]["entry_id"].is_null());
    assert_eq!(results[1]["ok"], true);
    assert_eq!(results[2]["error"]["code"], "NOT_FOUND");
    assert_eq!(results[3]["error"]["code"], "INVALID_INPUT");
    assert!(!fx.disk("a.txt").exists());
    assert!(!fx.disk("carpeta").exists());
    // No pasa por la papelera.
    assert!(fx.trash_dir_names().is_empty());
    assert!(fx.trash_entries(&fx.admin).await.is_empty());

    let resp = fx.post(&fx.admin, "purge", json!({ "paths": [] })).await;
    fx.app
        .assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
}

#[tokio::test]
async fn csrf_is_required_with_a_wrong_token_too() {
    let fx = EditFixture::new().await;
    fx.put("a.txt", b"a");
    let resp = fx
        .app
        .send(
            Req::new(Method::POST, &fx.url("trash"))
                .cookie(&fx.editor.token)
                .csrf("otro")
                .json(json!({ "paths": ["a.txt"] })),
        )
        .await;
    fx.app
        .assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");
    assert!(fx.disk("a.txt").exists());
}

#[cfg(target_os = "linux")]
mod linux {
    use super::*;
    use std::os::unix::fs::symlink;

    #[tokio::test]
    async fn symlinks_are_managed_as_links() {
        let fx = EditFixture::new().await;
        fx.put("carpeta/b.txt", b"b");
        let outside = tempfile::tempdir().expect("fuera");
        std::fs::write(outside.path().join("secreto"), b"s").expect("archivo");
        symlink("carpeta", fx.disk("atajo")).expect("symlink");
        symlink(outside.path().join("secreto"), fx.disk("externo")).expect("symlink");

        // Renombrar y mover un enlace externo actúa sobre el enlace.
        let resp = fx
            .post(
                &fx.editor,
                "rename",
                json!({ "path": "externo", "new_name": "enlace" }),
            )
            .await;
        assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
        assert_eq!(resp.json()["disabled"], true);
        let resp = move_items(&fx, &fx.editor, json!(["enlace"]), "carpeta").await;
        assert_eq!(item_results(&resp)[0]["new_path"], "carpeta/enlace");
        assert!(std::fs::symlink_metadata(fx.disk("carpeta/enlace"))
            .expect("enlace")
            .file_type()
            .is_symlink());

        // Borrado definitivo de un enlace a carpeta: el destino queda intacto.
        let resp = fx
            .post(
                &fx.admin,
                "purge",
                json!({ "paths": ["atajo", "carpeta/enlace"] }),
            )
            .await;
        assert!(item_results(&resp).iter().all(|r| r["ok"] == true));
        assert!(!fx.disk("atajo").exists());
        assert_eq!(fx.read("carpeta/b.txt"), b"b");
        assert!(outside.path().join("secreto").exists());

        // Un symlink a `.discodrilo` no sirve de destino.
        symlink(".discodrilo", fx.disk("interno")).expect("symlink");
        let resp = move_items(&fx, &fx.editor, json!(["carpeta/b.txt"]), "interno").await;
        assert!(resp.status.is_client_error(), "{}", resp.text());
        assert_eq!(fx.read("carpeta/b.txt"), b"b");
    }

    #[tokio::test]
    async fn windows_system_entries_stay_hidden_through_a_link_to_the_root() {
        let fx = EditFixture::new().await;
        fx.put("$RECYCLE.BIN/borrado.txt", b"x");
        fx.mkdir("docs");
        symlink("..", fx.disk("docs/raiz")).expect("symlink");
        for path in ["%24RECYCLE.BIN", "%24RECYCLE.BIN/borrado.txt"] {
            let url = format!("{}?path=docs/raiz/{path}", fx.url("info"));
            let resp = fx.app.send(Req::get(&url).session(&fx.editor)).await;
            fx.app
                .assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
        }
        let resp = fx
            .post(
                &fx.editor,
                "folders",
                json!({ "path": "docs/raiz", "name": "Config.Msi" }),
            )
            .await;
        fx.app
            .assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
        assert!(!fx.disk("Config.Msi").exists());
    }
}
