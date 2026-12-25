//! Fase 3: papelera (RF-8, ADR 0008, ADR 0025): borrar, listar, restaurar con
//! conflictos y padres ausentes u ocupados, purga a 30 días, purga y vaciado solo
//! admin, y fallos inyectados entre SQLite y disco sin pérdida silenciosa.

mod common;

use axum::http::StatusCode;
use common::{EditFixture, Req, EDITOR};
use discodrilo::db::trash::{self as trash_db, TrashRow};
use discodrilo::maintenance;
use discodrilo::trash::{EntryType, TrashState};
use serde_json::json;
use time::Duration;

async fn restore(fx: &EditFixture, session: &common::Session, id: &str) -> common::Resp {
    fx.app
        .send(Req::post(&fx.url(&format!("trash/{id}/restore"))).session(session))
        .await
}

async fn rows(fx: &EditFixture) -> Vec<TrashRow> {
    trash_db::all_for_share(&fx.app.state.db, &fx.peliculas)
        .await
        .expect("consulta")
}

#[tokio::test]
async fn delete_list_and_restore() {
    let fx = EditFixture::new().await;
    fx.put("docs/a.txt", b"hola");
    fx.put("docs/sub/b.txt", b"b");

    let resp = fx
        .post(
            &fx.editor,
            "trash",
            json!({ "paths": ["docs/a.txt", "docs/sub", "nada", ""] }),
        )
        .await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    let results = resp.json()["results"].as_array().expect("results").clone();
    assert_eq!(results[0]["ok"], true);
    assert!(results[0]["error"].is_null());
    let file_id = results[0]["entry_id"].as_str().expect("id").to_owned();
    assert_eq!(results[1]["ok"], true);
    assert_eq!(results[2]["ok"], false);
    assert!(results[2]["entry_id"].is_null());
    assert_eq!(results[2]["error"]["code"], "NOT_FOUND");
    assert_eq!(results[3]["error"]["code"], "INVALID_INPUT");
    assert!(!fx.disk("docs/a.txt").exists());
    assert!(!fx.disk("docs/sub").exists());
    assert_eq!(fx.trash_dir_names().len(), 2);

    let entries = fx.trash_entries(&fx.editor).await;
    assert_eq!(entries.len(), 2);
    let file = entries
        .iter()
        .find(|e| e["id"] == file_id.as_str())
        .expect("entrada");
    assert_eq!(file["name"], "a.txt");
    assert_eq!(file["original_path"], "docs/a.txt");
    assert_eq!(file["kind"], "file");
    assert_eq!(file["deleted_by"], EDITOR);
    assert_eq!(file["days_left"], 30);
    assert_eq!(file["deleted_at"], "2026-12-06T12:00:00.000Z");
    assert_eq!(file["purge_after"], "2027-01-05T12:00:00.000Z");
    let dir = entries
        .iter()
        .find(|e| e["name"] == "sub")
        .expect("carpeta");
    assert_eq!(dir["kind"], "dir");
    assert_eq!(dir["original_path"], "docs/sub");
    // Ninguna ruta del host ni el nombre interno.
    let text = serde_json::to_string(&entries).expect("json");
    for stored in fx.trash_dir_names() {
        assert!(!text.contains(&stored), "nombre interno expuesto");
    }

    // Un día después quedan 29.
    fx.app.advance(Duration::days(1));
    assert_eq!(fx.trash_entries(&fx.editor).await[0]["days_left"], 29);

    let resp = restore(&fx, &fx.editor, &file_id).await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    assert_eq!(
        resp.json(),
        json!({ "path": "docs/a.txt", "renamed": false })
    );
    assert_eq!(fx.read("docs/a.txt"), b"hola");
    assert_eq!(fx.trash_entries(&fx.editor).await.len(), 1);
    assert_eq!(rows(&fx).await.len(), 1);

    // Ya restaurada, desconocida o de otro share: 404.
    for (share, id) in [
        (&fx.peliculas, file_id.as_str()),
        (&fx.peliculas, "no-existe"),
        (&fx.archivos, dir["id"].as_str().expect("id")),
    ] {
        let resp = fx
            .app
            .send(
                Req::post(&format!("/api/v1/shares/{share}/trash/{id}/restore")).session(&fx.admin),
            )
            .await;
        fx.app
            .assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
    }
}

#[tokio::test]
async fn restore_with_conflicts_uses_restored_suffix() {
    let fx = EditFixture::new().await;
    fx.put("docs/foto.jpg", b"original");
    fx.put("Fotos/x.txt", b"x");

    let first = fx.trash(&fx.editor, &["docs/foto.jpg", "Fotos"]).await;
    fx.put("docs/foto.jpg", b"nuevo");
    fx.put("Fotos/y.txt", b"y");

    let resp = restore(&fx, &fx.editor, &first[0]).await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    assert_eq!(
        resp.json(),
        json!({ "path": "docs/foto (restaurado).jpg", "renamed": true })
    );
    assert_eq!(fx.read("docs/foto.jpg"), b"nuevo");
    assert_eq!(fx.read("docs/foto (restaurado).jpg"), b"original");

    let resp = restore(&fx, &fx.editor, &first[1]).await;
    assert_eq!(
        resp.json(),
        json!({ "path": "Fotos (restaurado)", "renamed": true })
    );
    assert_eq!(fx.read("Fotos (restaurado)/x.txt"), b"x");

    // Segundo conflicto: `(restaurado 2)`.
    let again = fx.trash(&fx.editor, &["docs/foto.jpg"]).await;
    fx.put("docs/foto.jpg", b"tercero");
    let resp = restore(&fx, &fx.editor, &again[0]).await;
    assert_eq!(
        resp.json(),
        json!({ "path": "docs/foto (restaurado 2).jpg", "renamed": true })
    );
    assert_eq!(fx.read("docs/foto (restaurado 2).jpg"), b"nuevo");
}

#[tokio::test]
async fn restore_recreates_missing_parents_and_fails_on_occupied_ones() {
    let fx = EditFixture::new().await;
    fx.put("docs/sub/b.txt", b"b");
    fx.put("otros/c.txt", b"c");

    let ids = fx
        .trash(&fx.editor, &["docs/sub/b.txt", "otros/c.txt"])
        .await;
    std::fs::remove_dir_all(fx.disk("docs")).expect("borra");
    let resp = restore(&fx, &fx.editor, &ids[0]).await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    assert_eq!(resp.json()["path"], "docs/sub/b.txt");
    assert_eq!(fx.read("docs/sub/b.txt"), b"b");

    // Un archivo ocupa el lugar de una carpeta padre: 409 y sigue en la papelera.
    std::fs::remove_dir_all(fx.disk("otros")).expect("borra");
    fx.put("otros", b"soy un archivo");
    let resp = restore(&fx, &fx.editor, &ids[1]).await;
    fx.app.assert_error(&resp, StatusCode::CONFLICT, "CONFLICT");
    let entries = fx.trash_entries(&fx.editor).await;
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0]["id"], ids[1].as_str());
    assert_eq!(rows(&fx).await[0].state, TrashState::Trashed);
    assert!(rows(&fx).await[0].restore_path.is_none());
    assert_eq!(fx.read("otros"), b"soy un archivo");
    assert_eq!(fx.trash_dir_names().len(), 1);

    // Al quitar el obstáculo se puede restaurar.
    std::fs::remove_file(fx.disk("otros")).expect("borra");
    let resp = restore(&fx, &fx.editor, &ids[1]).await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    assert_eq!(fx.read("otros/c.txt"), b"c");
}

#[tokio::test]
async fn editors_share_the_trash_of_a_share() {
    let fx = EditFixture::new().await;
    fx.put("a.txt", b"a");
    let ids = fx.trash(&fx.editor, &["a.txt"]).await;
    let seen = fx.trash_entries(&fx.editor2).await;
    assert_eq!(seen.len(), 1);
    assert_eq!(seen[0]["deleted_by"], EDITOR);
    // El admin también la ve.
    assert_eq!(fx.trash_entries(&fx.admin).await.len(), 1);
    let resp = restore(&fx, &fx.editor2, &ids[0]).await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    assert_eq!(fx.read("a.txt"), b"a");
}

#[tokio::test]
async fn author_label_survives_user_deletion() {
    let fx = EditFixture::new().await;
    fx.put("a.txt", b"a");
    fx.trash(&fx.editor, &["a.txt"]).await;
    let resp = fx
        .app
        .send(Req::delete(&format!("/api/v1/admin/users/{}", fx.editor.user_id)).session(&fx.admin))
        .await;
    assert!(resp.status.is_success(), "{}", resp.text());
    let entries = fx.trash_entries(&fx.admin).await;
    assert_eq!(entries[0]["deleted_by"], EDITOR);
    assert!(rows(&fx).await[0].deleted_by.is_none());
}

#[tokio::test]
async fn trash_is_paginated_newest_first() {
    let fx = EditFixture::new().await;
    for i in 0..5 {
        fx.put(&format!("f{i}.txt"), b"x");
        fx.trash(&fx.editor, &[&format!("f{i}.txt")]).await;
        fx.app.advance(Duration::minutes(1));
    }
    let mut names = Vec::new();
    let mut cursor: Option<String> = None;
    let mut pages = 0;
    loop {
        let mut url = format!("{}?limit=2", fx.url("trash"));
        if let Some(c) = &cursor {
            url.push_str(&format!("&cursor={c}"));
        }
        let resp = fx.app.send(Req::get(&url).session(&fx.editor)).await;
        assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
        let body = resp.json();
        let page = body["entries"].as_array().expect("entries");
        assert!(page.len() <= 2);
        names.extend(
            page.iter()
                .map(|e| e["name"].as_str().expect("name").to_owned()),
        );
        pages += 1;
        match body["next_cursor"].as_str() {
            Some(next) => cursor = Some(next.to_owned()),
            None => break,
        }
    }
    assert_eq!(pages, 3);
    assert_eq!(names, ["f4.txt", "f3.txt", "f2.txt", "f1.txt", "f0.txt"]);

    for query in ["limit=0", "limit=501", "limit=x", "cursor=basura"] {
        let resp = fx
            .app
            .send(Req::get(&format!("{}?{query}", fx.url("trash"))).session(&fx.editor))
            .await;
        fx.app
            .assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
    }
}

/// `GET /trash`: `(share_id, nombre)` de cada entrada y `(share_id, count)`.
async fn all_trash(
    fx: &EditFixture,
    session: &common::Session,
) -> (Vec<(String, String)>, Vec<(String, i64)>) {
    let resp = fx
        .app
        .send(Req::get("/api/v1/trash").session(session))
        .await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    let body = resp.json();
    let text = |v: &serde_json::Value| v.as_str().expect("texto").to_owned();
    let entries = body["entries"].as_array().expect("entries").iter();
    let counts = body["counts"].as_array().expect("counts").iter();
    (
        entries
            .map(|e| (text(&e["share_id"]), text(&e["name"])))
            .collect(),
        counts
            .map(|c| (text(&c["share_id"]), c["count"].as_i64().expect("count")))
            .collect(),
    )
}

#[tokio::test]
async fn all_trash_joins_only_the_shares_the_user_can_edit() {
    let mut fx = EditFixture::new().await;
    let (peliculas, archivos) = (fx.peliculas.clone(), fx.archivos.clone());
    let pair = |share: &String, name: &str| (share.clone(), name.to_owned());
    assert_eq!(all_trash(&fx, &fx.admin).await, (vec![], vec![]));

    // Se alternan los dos shares: la lista va por fecha, no por carpeta.
    for (share, dir, name) in [
        (&peliculas, "peliculas", "uno.txt"),
        (&archivos, "archivos", "dos.txt"),
        (&peliculas, "peliculas", "tres.txt"),
    ] {
        std::fs::write(fx.app.shares_dir().join(dir).join(name), b"x").expect("archivo");
        let resp = fx
            .app
            .send(
                Req::post(&format!("/api/v1/shares/{share}/trash"))
                    .session(&fx.admin)
                    .json(json!({ "paths": [name] })),
            )
            .await;
        assert_eq!(resp.json()["results"][0]["ok"], true, "{}", resp.text());
        fx.app.advance(Duration::minutes(1));
    }

    let (entries, counts) = all_trash(&fx, &fx.admin).await;
    assert_eq!(
        entries,
        [
            pair(&peliculas, "tres.txt"),
            pair(&archivos, "dos.txt"),
            pair(&peliculas, "uno.txt"),
        ]
    );
    // Los recuentos, en el orden de los shares (por nombre).
    assert_eq!(counts, [(archivos.clone(), 1), (peliculas.clone(), 2)]);

    // La editora solo edita `peliculas`; quien solo ve o no tiene acceso, nada.
    let (entries, counts) = all_trash(&fx, &fx.editor).await;
    assert_eq!(
        entries,
        [pair(&peliculas, "tres.txt"), pair(&peliculas, "uno.txt")]
    );
    assert_eq!(counts, [(peliculas.clone(), 2)]);
    assert_eq!(all_trash(&fx, &fx.viewer).await, (vec![], vec![]));
    assert_eq!(all_trash(&fx, &fx.outsider).await, (vec![], vec![]));
    let resp = fx.app.send(Req::get("/api/v1/trash")).await;
    fx.app
        .assert_error(&resp, StatusCode::UNAUTHORIZED, "UNAUTHENTICATED");

    // Paginada: el cursor pasa de un share a otro y los recuentos son del total.
    let mut names = Vec::new();
    let mut url = "/api/v1/trash?limit=1".to_owned();
    loop {
        let body = fx.app.send(Req::get(&url).session(&fx.admin)).await.json();
        assert_eq!(body["entries"].as_array().expect("entries").len(), 1);
        assert_eq!(body["counts"].as_array().expect("counts").len(), 2);
        names.push(
            body["entries"][0]["name"]
                .as_str()
                .expect("name")
                .to_owned(),
        );
        match body["next_cursor"].as_str() {
            Some(next) => url = format!("/api/v1/trash?limit=1&cursor={next}"),
            None => break,
        }
    }
    assert_eq!(names, ["tres.txt", "dos.txt", "uno.txt"]);
    for query in ["limit=0", "limit=501", "cursor=basura"] {
        let resp = fx
            .app
            .send(Req::get(&format!("/api/v1/trash?{query}")).session(&fx.admin))
            .await;
        fx.app
            .assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
    }

    // Un share de solo lectura no tiene papelera, tampoco para el admin.
    fx.app.mark_read_only(&peliculas);
    let (entries, counts) = all_trash(&fx, &fx.admin).await;
    assert_eq!(entries, [pair(&archivos, "dos.txt")]);
    assert_eq!(counts, [(archivos, 1)]);
}

#[tokio::test]
async fn automatic_purge_after_thirty_days() {
    let fx = EditFixture::new().await;
    fx.put("viejo.txt", b"v");
    fx.put("carpeta/x.txt", b"x");
    fx.trash(&fx.editor, &["viejo.txt", "carpeta"]).await;
    fx.app.advance(Duration::days(10));
    fx.put("reciente.txt", b"r");
    fx.trash(&fx.editor, &["reciente.txt"]).await;

    fx.app.advance(Duration::days(29) - Duration::days(10));
    maintenance::run_once(&fx.app.state).await;
    assert_eq!(
        fx.trash_entries(&fx.editor).await.len(),
        3,
        "29 días: siguen"
    );
    assert_eq!(fx.trash_dir_names().len(), 3);
    let oldest = fx
        .trash_entries(&fx.editor)
        .await
        .into_iter()
        .filter(|e| e["name"] != "reciente.txt")
        .map(|e| e["days_left"].as_i64().expect("días"))
        .collect::<Vec<_>>();
    assert_eq!(oldest, [1, 1]);

    fx.app.advance(Duration::days(1));
    maintenance::run_once(&fx.app.state).await;
    let left = fx.trash_entries(&fx.editor).await;
    assert_eq!(left.len(), 1, "30 días: purgados");
    assert_eq!(left[0]["name"], "reciente.txt");
    assert_eq!(left[0]["days_left"], 10);
    assert_eq!(fx.trash_dir_names().len(), 1, "archivos borrados del disco");
    assert_eq!(rows(&fx).await.len(), 1);
}

#[tokio::test]
async fn maintenance_does_not_purge_read_only_shares() {
    let mut fx = EditFixture::new().await;
    fx.put("a.txt", b"a");
    fx.trash(&fx.editor, &["a.txt"]).await;
    let peliculas = fx.peliculas.clone();
    fx.app.mark_read_only(&peliculas);
    fx.app.advance(Duration::days(31));
    maintenance::run_once(&fx.app.state).await;
    assert_eq!(rows(&fx).await.len(), 1);
    assert_eq!(rows(&fx).await[0].state, TrashState::Trashed);
    assert_eq!(fx.trash_dir_names().len(), 1);
}

#[tokio::test]
async fn only_admin_purges_and_empties() {
    let fx = EditFixture::new().await;
    for name in ["a.txt", "b.txt", "c.txt", "d.txt"] {
        fx.put(name, b"x");
    }
    let ids = fx
        .trash(&fx.editor, &["a.txt", "b.txt", "c.txt", "d.txt"])
        .await;

    let purge_one = |id: &str| Req::delete(&fx.url(&format!("trash/{id}")));
    let resp = fx.app.send(purge_one(&ids[0]).session(&fx.editor)).await;
    fx.app
        .assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");
    let resp = fx
        .app
        .send(Req::delete(&fx.url("trash")).session(&fx.editor2))
        .await;
    fx.app
        .assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");
    assert_eq!(fx.trash_dir_names().len(), 4);

    let resp = fx.app.send(purge_one(&ids[0]).session(&fx.admin)).await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT, "{}", resp.text());
    assert!(resp.body.is_empty());
    assert_eq!(fx.trash_dir_names().len(), 3);
    let resp = fx.app.send(purge_one(&ids[0]).session(&fx.admin)).await;
    fx.app
        .assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
    // De otro share: 404.
    let resp = fx
        .app
        .send(
            Req::delete(&format!("/api/v1/shares/{}/trash/{}", fx.archivos, ids[1]))
                .session(&fx.admin),
        )
        .await;
    fx.app
        .assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");

    let resp = fx
        .app
        .send(Req::delete(&fx.url("trash")).session(&fx.admin))
        .await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    assert_eq!(resp.json(), json!({ "purged": 3, "failed": 0 }));
    assert!(fx.trash_dir_names().is_empty());
    assert!(fx.trash_entries(&fx.admin).await.is_empty());
    assert!(rows(&fx).await.is_empty());
    // Vaciar una papelera vacía.
    let resp = fx
        .app
        .send(Req::delete(&fx.url("trash")).session(&fx.admin))
        .await;
    assert_eq!(resp.json(), json!({ "purged": 0, "failed": 0 }));
}

#[tokio::test]
async fn only_admin_empties_every_share_at_once() {
    let mut fx = EditFixture::new().await;
    let (peliculas, archivos) = (fx.peliculas.clone(), fx.archivos.clone());
    for (share, dir, names) in [
        (&peliculas, "peliculas", vec!["a.txt", "b.txt"]),
        (&archivos, "archivos", vec!["c.txt"]),
    ] {
        for name in &names {
            std::fs::write(fx.app.shares_dir().join(dir).join(name), b"x").expect("archivo");
        }
        let resp = fx
            .app
            .send(
                Req::post(&format!("/api/v1/shares/{share}/trash"))
                    .session(&fx.admin)
                    .json(json!({ "paths": names })),
            )
            .await;
        assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    }
    let empty = || Req::delete("/api/v1/trash");

    // Ni con `editar`, ni sin sesión, ni sin CSRF.
    for session in [&fx.editor, &fx.viewer, &fx.outsider] {
        let resp = fx.app.send(empty().session(session)).await;
        fx.app
            .assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");
    }
    let resp = fx.app.send(empty()).await;
    fx.app
        .assert_error(&resp, StatusCode::UNAUTHORIZED, "UNAUTHENTICATED");
    let resp = fx.app.send(empty().cookie(&fx.admin.token)).await;
    fx.app
        .assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");
    assert_eq!(all_trash(&fx, &fx.admin).await.0.len(), 3);

    // El de solo lectura no se toca: `ro` prevalece también para el admin.
    fx.app.mark_read_only(&archivos);
    let resp = fx.app.send(empty().session(&fx.admin)).await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    assert_eq!(resp.json(), json!({ "purged": 2, "failed": 0 }));
    assert!(fx.trash_dir_names().is_empty());
    assert!(rows(&fx).await.is_empty());
    let left = trash_db::all_for_share(&fx.app.state.db, &archivos)
        .await
        .expect("consulta");
    assert_eq!(left.len(), 1);
}

#[tokio::test]
async fn emptying_all_sums_every_share() {
    let fx = EditFixture::new().await;
    for (share, dir, name) in [
        (&fx.peliculas, "peliculas", "a.txt"),
        (&fx.archivos, "archivos", "b.txt"),
    ] {
        std::fs::write(fx.app.shares_dir().join(dir).join(name), b"x").expect("archivo");
        let resp = fx
            .app
            .send(
                Req::post(&format!("/api/v1/shares/{share}/trash"))
                    .session(&fx.admin)
                    .json(json!({ "paths": [name] })),
            )
            .await;
        assert_eq!(resp.json()["results"][0]["ok"], true, "{}", resp.text());
    }

    for purged in [2, 0] {
        let resp = fx
            .app
            .send(Req::delete("/api/v1/trash").session(&fx.admin))
            .await;
        assert_eq!(resp.json(), json!({ "purged": purged, "failed": 0 }));
        assert_eq!(all_trash(&fx, &fx.admin).await, (vec![], vec![]));
    }
    assert!(rows(&fx).await.is_empty());
}

#[tokio::test]
async fn internal_dir_is_never_listed_or_accessible() {
    let fx = EditFixture::new().await;
    fx.put("a.txt", b"a");
    fx.trash(&fx.editor, &["a.txt"]).await;
    let stored = fx.trash_dir_names().remove(0);

    let resp = fx
        .app
        .send(Req::get(&common::share_url(&fx.peliculas, "entries", "")).session(&fx.admin))
        .await;
    assert_eq!(resp.status, StatusCode::OK);
    assert_eq!(resp.json()["entries"], json!([]));
    for path in [
        ".discodrilo".to_owned(),
        ".discodrilo/trash".to_owned(),
        format!(".discodrilo/trash/{stored}"),
    ] {
        for endpoint in ["entries", "info", "download"] {
            let resp = fx
                .app
                .send(
                    Req::get(&common::share_url(&fx.peliculas, endpoint, &path)).session(&fx.admin),
                )
                .await;
            fx.app
                .assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
        }
        for endpoint in ["trash", "purge"] {
            let resp = fx
                .post(&fx.admin, endpoint, json!({ "paths": [path] }))
                .await;
            assert_eq!(resp.json()["results"][0]["error"]["code"], "NOT_FOUND");
        }
        let resp = fx
            .post(
                &fx.admin,
                "rename",
                json!({ "path": path, "new_name": "visible" }),
            )
            .await;
        fx.app
            .assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
        let resp = fx
            .post(
                &fx.admin,
                "move",
                json!({ "paths": [path], "destination": "" }),
            )
            .await;
        assert_eq!(resp.json()["results"][0]["error"]["code"], "NOT_FOUND");
    }
    let resp = fx
        .app
        .send(Req::get(&format!("{}?q={stored}", fx.url("search"))).session(&fx.admin))
        .await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    assert_eq!(resp.json()["results"], json!([]));
    assert_eq!(fx.trash_dir_names(), [stored]);
}

// --- Fallos inyectados (criterio de salida de la fase 3) ----------------------------

#[tokio::test]
async fn failed_move_to_trash_keeps_the_original_and_no_row() {
    let fx = EditFixture::new().await;
    fx.put("a.txt", b"a");
    // La papelera no se puede crear: `.discodrilo` es un archivo.
    fx.put(".discodrilo", b"estorbo");
    let resp = fx
        .post(&fx.editor, "trash", json!({ "paths": ["a.txt"] }))
        .await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    let result = &resp.json()["results"][0];
    assert_eq!(result["ok"], false, "{result}");
    assert!(result["entry_id"].is_null());
    assert!(result["error"]["code"].is_string());
    assert_eq!(fx.read("a.txt"), b"a", "el original sigue intacto");
    assert!(rows(&fx).await.is_empty(), "sin fila huérfana");
    assert!(fx.trash_entries(&fx.editor).await.is_empty());
}

fn row(fx: &EditFixture, id: &str, original: &str, stored: &str, state: TrashState) -> TrashRow {
    TrashRow {
        id: id.to_owned(),
        share_id: fx.peliculas.clone(),
        original_path: original.to_owned(),
        stored_name: stored.to_owned(),
        entry_type: EntryType::File,
        deleted_by: None,
        deleted_by_label: "edu".to_owned(),
        deleted_at: "2026-12-06T12:00:00.000Z".to_owned(),
        purge_after: "2027-01-05T12:00:00.000Z".to_owned(),
        state,
        restore_path: (state == TrashState::Restoring).then(|| original.to_owned()),
    }
}

#[tokio::test]
async fn startup_reconciles_every_intermediate_state() {
    let fx = EditFixture::new().await;
    let db = &fx.app.state.db;
    // `deleting` con el archivo ya en la papelera → `trashed`.
    fx.put(".discodrilo/trash/s1", b"uno");
    // `deleting` sin archivo en la papelera → fila borrada, original intacto.
    fx.put("docs/dos.txt", b"dos");
    // `restoring` con el archivo aún en la papelera → `trashed`.
    fx.put(".discodrilo/trash/s3", b"tres");
    // `restoring` ya restaurado → fila borrada, archivo restaurado intacto.
    fx.put("docs/cuatro.txt", b"cuatro");
    // `purging` → se completa la purga.
    fx.put(".discodrilo/trash/s5", b"cinco");
    fx.mkdir(".discodrilo/trash/s6/sub");
    fx.put(".discodrilo/trash/s6/sub/x", b"x");
    // Huérfano: nunca se borra.
    fx.put(".discodrilo/trash/huerfano", b"huerfano");
    // `trashed` normal: no se toca.
    fx.put(".discodrilo/trash/s7", b"siete");
    for r in [
        row(&fx, "r1", "docs/uno.txt", "s1", TrashState::Deleting),
        row(&fx, "r2", "docs/dos.txt", "s2", TrashState::Deleting),
        row(&fx, "r3", "docs/tres.txt", "s3", TrashState::Restoring),
        row(&fx, "r4", "docs/cuatro.txt", "s4", TrashState::Restoring),
        row(&fx, "r5", "docs/cinco.txt", "s5", TrashState::Purging),
        row(&fx, "r6", "docs/seis", "s6", TrashState::Purging),
        row(&fx, "r7", "docs/siete.txt", "s7", TrashState::Trashed),
    ] {
        trash_db::insert(db, &r).await.expect("inserta");
    }

    let app = fx.app.restart().await;
    let fx = EditFixture { app, ..fx };

    let states: Vec<(String, TrashState, Option<String>)> = rows(&fx)
        .await
        .into_iter()
        .map(|r| (r.id, r.state, r.restore_path))
        .collect();
    assert_eq!(
        states,
        [
            ("r1".to_owned(), TrashState::Trashed, None),
            ("r3".to_owned(), TrashState::Trashed, None),
            ("r7".to_owned(), TrashState::Trashed, None),
        ]
    );
    // Ningún archivo desaparece salvo los que se estaban purgando.
    let mut names = fx.trash_dir_names();
    names.sort();
    assert_eq!(names, ["huerfano", "s1", "s3", "s7"]);
    assert_eq!(fx.read("docs/dos.txt"), b"dos");
    assert_eq!(fx.read("docs/cuatro.txt"), b"cuatro");
    assert_eq!(fx.read(".discodrilo/trash/huerfano"), b"huerfano");

    // Las conciliadas se ven y se restauran (la sesión sobrevive al reinicio).
    let entries = fx.trash_entries(&fx.editor).await;
    assert_eq!(entries.len(), 3);
    let resp = restore(&fx, &fx.editor, "r1").await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    assert_eq!(fx.read("docs/uno.txt"), b"uno");

    // El huérfano sobrevive también al mantenimiento y a la purga a 30 días.
    fx.app.advance(Duration::days(400));
    maintenance::run_once(&fx.app.state).await;
    assert_eq!(fx.trash_dir_names(), ["huerfano"]);
    assert!(rows(&fx).await.is_empty());
    let app = fx.app.restart().await;
    assert_eq!(
        std::fs::read(
            app.shares_dir()
                .join("peliculas/.discodrilo/trash/huerfano")
        )
        .expect("huérfano"),
        b"huerfano"
    );
}

/// Una entrada borrada antes de reservar los nombres del sistema de Windows no se
/// restaura en la raíz, pero sigue en la papelera y se purga como las demás.
#[tokio::test]
async fn an_old_windows_system_entry_stays_in_the_trash_until_purged() {
    let fx = EditFixture::new().await;
    fx.put(".discodrilo/trash/s1", b"uno");
    let old = row(&fx, "r1", "pagefile.sys", "s1", TrashState::Trashed);
    trash_db::insert(&fx.app.state.db, &old)
        .await
        .expect("inserta");
    let resp = restore(&fx, &fx.editor, "r1").await;
    fx.app
        .assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
    assert_eq!(rows(&fx).await[0].state, TrashState::Trashed);
    assert!(!fx.disk("pagefile.sys").exists());
    assert_eq!(fx.read(".discodrilo/trash/s1"), b"uno");

    fx.app.advance(Duration::days(31));
    maintenance::run_once(&fx.app.state).await;
    assert!(rows(&fx).await.is_empty());
    assert!(fx.trash_dir_names().is_empty());
}

#[tokio::test]
async fn reconciliation_skips_unmounted_and_read_only_shares() {
    let mut fx = EditFixture::new().await;
    // Solo lectura: ni el disco ni la fila se tocan.
    fx.put(".discodrilo/trash/ro", b"ro");
    trash_db::insert(
        &fx.app.state.db,
        &row(&fx, "ro", "ro.txt", "ro", TrashState::Purging),
    )
    .await
    .expect("inserta");
    let peliculas = fx.peliculas.clone();
    fx.app.mark_read_only(&peliculas);
    discodrilo::trash::reconcile(&fx.app.state).await;
    assert_eq!(rows(&fx).await[0].state, TrashState::Purging);
    assert_eq!(fx.read(".discodrilo/trash/ro"), b"ro");

    let db = &fx.app.state.db;
    let archivos = fx.archivos.clone();
    let mut pending = row(&fx, "r1", "x.txt", "s1", TrashState::Purging);
    pending.share_id = archivos.clone();
    trash_db::insert(db, &pending).await.expect("inserta");

    // `archivos` desaparece durante el reinicio: la fila no se toca.
    let app = fx
        .app
        .restart_with(|shares| {
            std::fs::rename(shares.join("archivos"), shares.join(".aparte")).expect("mueve");
        })
        .await;
    let left = trash_db::all_for_share(&app.state.db, &archivos)
        .await
        .expect("consulta");
    assert_eq!(left.len(), 1);
    assert_eq!(left[0].state, TrashState::Purging);

    // Reaparece: se completa.
    let app = app
        .restart_with(|shares| {
            std::fs::rename(shares.join(".aparte"), shares.join("archivos")).expect("mueve");
            std::fs::create_dir_all(shares.join("archivos/.discodrilo/trash")).expect("papelera");
            std::fs::write(shares.join("archivos/.discodrilo/trash/s1"), b"x").expect("archivo");
        })
        .await;
    assert!(trash_db::all_for_share(&app.state.db, &archivos)
        .await
        .expect("consulta")
        .is_empty());
    assert!(!app
        .shares_dir()
        .join("archivos/.discodrilo/trash/s1")
        .exists());
}

#[tokio::test]
async fn startup_does_not_create_the_internal_dir() {
    let fx = EditFixture::new().await;
    let app = fx.app.restart().await;
    for share in ["peliculas", "archivos"] {
        assert!(!app.shares_dir().join(share).join(".discodrilo").exists());
    }
}

// --- Hallazgos de la auditoría de la fase 3 ------------------------------------------

#[tokio::test]
async fn restored_folders_with_dots_keep_the_suffix_at_the_end() {
    let fx = EditFixture::new().await;
    fx.put("Fotos 2024.06/a.jpg", b"a");
    let ids = fx.trash(&fx.editor, &["Fotos 2024.06"]).await;
    fx.mkdir("Fotos 2024.06");
    let resp = restore(&fx, &fx.editor, &ids[0]).await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    assert_eq!(resp.json()["path"], "Fotos 2024.06 (restaurado)");
    assert_eq!(fx.read("Fotos 2024.06 (restaurado)/a.jpg"), b"a");
}

#[tokio::test]
async fn restore_without_a_free_name_that_fits_is_a_clear_conflict() {
    let fx = EditFixture::new().await;
    // 251 bytes: con « (restaurado)» ya no cabe en 255.
    let name = format!("{}.txt", "x".repeat(247));
    fx.put(&name, b"original");
    let ids = fx.trash(&fx.editor, &[name.as_str()]).await;
    fx.put(&name, b"nuevo");
    let resp = restore(&fx, &fx.editor, &ids[0]).await;
    fx.app.assert_error(&resp, StatusCode::CONFLICT, "CONFLICT");
    // Nada se pierde: sigue en la papelera y el nuevo archivo intacto.
    assert_eq!(fx.trash_entries(&fx.editor).await.len(), 1);
    assert_eq!(fx.read(&name), b"nuevo");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn concurrent_restore_and_purge_act_once() {
    let fx = EditFixture::new().await;
    fx.put("docs/a.txt", b"a");
    let ids = fx.trash(&fx.editor, &["docs/a.txt"]).await;
    let restore_url = fx.url(&format!("trash/{}/restore", ids[0]));
    let purge_url = fx.url(&format!("trash/{}", ids[0]));
    let (restored, purged) = tokio::join!(
        fx.app.send(Req::post(&restore_url).session(&fx.editor)),
        fx.app.send(Req::delete(&purge_url).session(&fx.admin)),
    );
    let restored_ok = restored.status == StatusCode::OK;
    let purged_ok = purged.status == StatusCode::NO_CONTENT;
    assert!(
        restored_ok ^ purged_ok,
        "{} {}",
        restored.status,
        purged.status
    );
    assert!(rows(&fx).await.is_empty());
    assert_eq!(fx.disk("docs/a.txt").exists(), restored_ok);
    assert!(fx.trash_dir_names().is_empty());
}

#[tokio::test]
async fn reconciliation_waits_when_the_trash_dir_is_missing() {
    // Punto de montaje vacío (disco sin montar): no hay `.discodrilo`, pero sí
    // anotaciones pendientes. No se cierran, para poder restaurar cuando vuelva.
    let fx = EditFixture::new().await;
    for r in [
        row(&fx, "r1", "docs/uno.txt", "s1", TrashState::Deleting),
        row(&fx, "r2", "docs/dos.txt", "s2", TrashState::Restoring),
    ] {
        trash_db::insert(&fx.app.state.db, &r)
            .await
            .expect("inserta");
    }
    let app = fx.app.restart().await;
    let fx = EditFixture { app, ..fx };
    let states: Vec<TrashState> = rows(&fx).await.into_iter().map(|r| r.state).collect();
    assert_eq!(states, [TrashState::Deleting, TrashState::Restoring]);
}

#[cfg(target_os = "linux")]
mod linux {
    use super::*;
    use std::os::unix::fs::symlink;

    #[tokio::test]
    async fn items_deleted_through_an_internal_symlink_can_be_restored() {
        let fx = EditFixture::new().await;
        fx.put("carpeta/b.txt", b"b");
        symlink("carpeta", fx.disk("atajo")).expect("symlink");
        let ids = fx.trash(&fx.editor, &["atajo/b.txt"]).await;
        let entries = fx.trash_entries(&fx.editor).await;
        assert_eq!(entries[0]["original_path"], "carpeta/b.txt");
        let resp = restore(&fx, &fx.editor, &ids[0]).await;
        assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
        assert_eq!(fx.read("carpeta/b.txt"), b"b");
    }

    #[tokio::test]
    async fn symlinks_go_to_the_trash_as_links() {
        let fx = EditFixture::new().await;
        fx.put("carpeta/b.txt", b"b");
        let outside = tempfile::tempdir().expect("fuera");
        std::fs::write(outside.path().join("secreto"), b"s").expect("archivo");
        symlink("carpeta", fx.disk("atajo")).expect("symlink");
        symlink(outside.path().join("secreto"), fx.disk("externo")).expect("symlink");

        let ids = fx.trash(&fx.editor, &["atajo", "externo"]).await;
        let entries = fx.trash_entries(&fx.editor).await;
        assert!(
            entries.iter().all(|e| e["kind"] == "symlink"),
            "{entries:?}"
        );
        assert_eq!(fx.read("carpeta/b.txt"), b"b");

        // Restaurar devuelve el enlace, no una copia del destino.
        let resp = restore(&fx, &fx.editor, &ids[0]).await;
        assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
        assert!(std::fs::symlink_metadata(fx.disk("atajo"))
            .expect("enlace")
            .file_type()
            .is_symlink());

        // Purgar el enlace externo no toca su destino.
        let resp = fx
            .app
            .send(Req::delete(&fx.url(&format!("trash/{}", ids[1]))).session(&fx.admin))
            .await;
        assert_eq!(resp.status, StatusCode::NO_CONTENT);
        assert!(outside.path().join("secreto").exists());
    }

    /// Un fallo real de permisos del sistema al mover a la papelera: el original
    /// sigue en su sitio y no queda fila (solo sin privilegios de root).
    #[tokio::test]
    async fn permission_denied_during_delete_is_reported() {
        use std::os::unix::fs::PermissionsExt;
        if nix_is_root() {
            return;
        }
        let fx = EditFixture::new().await;
        fx.put("bloqueada/a.txt", b"a");
        std::fs::set_permissions(fx.disk("bloqueada"), std::fs::Permissions::from_mode(0o555))
            .expect("chmod");
        let resp = fx
            .post(&fx.editor, "trash", json!({ "paths": ["bloqueada/a.txt"] }))
            .await;
        let result = &resp.json()["results"][0];
        assert_eq!(result["ok"], false);
        assert_eq!(result["error"]["code"], "FORBIDDEN");
        std::fs::set_permissions(fx.disk("bloqueada"), std::fs::Permissions::from_mode(0o755))
            .expect("chmod");
        assert_eq!(fx.read("bloqueada/a.txt"), b"a");
        assert!(rows(&fx).await.is_empty());
    }

    fn nix_is_root() -> bool {
        std::fs::read_to_string("/proc/self/status")
            .ok()
            .and_then(|s| {
                s.lines()
                    .find(|l| l.starts_with("Uid:"))
                    .map(|l| l.split_whitespace().nth(1) == Some("0"))
            })
            .unwrap_or(false)
    }
}
