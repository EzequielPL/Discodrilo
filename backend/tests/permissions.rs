//! Fase 1: administración de usuarios (RF-3, ADR 0023), protección del último admin,
//! matriz de permisos y shares visibles (RF-3, ADR 0007).

mod common;

use axum::http::StatusCode;
use common::{Req, Session, TestApp, ADMIN_PASSWORD};
use discodrilo::auth::tokens;
use serde_json::{json, Value};

const PASSWORD: &str = "contraseña-segura";

fn user_url(id: &str) -> String {
    format!("/api/v1/admin/users/{id}")
}

fn permissions_url(id: &str) -> String {
    format!("/api/v1/admin/users/{id}/permissions")
}

/// Permisos de un usuario como lista ordenada (share_id, level).
async fn permissions_of(app: &TestApp, admin: &Session, id: &str) -> Vec<(String, String)> {
    let resp = app.send(Req::get(&user_url(id)).session(admin)).await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    let mut entries: Vec<_> = resp.json()["permissions"]
        .as_array()
        .expect("permisos")
        .iter()
        .map(|p| {
            (
                p["share_id"].as_str().expect("share_id").to_owned(),
                p["level"].as_str().expect("level").to_owned(),
            )
        })
        .collect();
    entries.sort();
    entries
}

fn sorted(mut entries: Vec<(String, String)>) -> Vec<(String, String)> {
    entries.sort();
    entries
}

// --- Acceso a /admin --------------------------------------------------------------

#[tokio::test]
async fn non_admin_is_forbidden_on_admin_routes() {
    let app = TestApp::new().await;
    let admin = app.setup_admin().await;
    let admin_id = admin.user_id.clone();
    app.create_user(&admin, "ana", PASSWORD, "user", json!([]))
        .await;
    let ana = app.login_ok("ana", PASSWORD).await;

    let routes = [
        Req::get("/api/v1/admin/users"),
        Req::post("/api/v1/admin/users").json(json!({
            "username": "colado", "password": PASSWORD, "role": "admin"
        })),
        Req::get(&user_url(&admin_id)),
        Req::patch(&user_url(&admin_id)).json(json!({ "role": "user" })),
        Req::delete(&user_url(&admin_id)),
        Req::put(&format!("{}/password", user_url(&admin_id)))
            .json(json!({ "password": "secuestrada" })),
        Req::put(&permissions_url(&ana.user_id)).json(json!({ "permissions": [] })),
        Req::get("/api/v1/admin/shares"),
    ];
    for req in routes {
        let uri = req.uri().to_owned();
        let resp = app.send(req.session(&ana)).await;
        assert_eq!(resp.status, StatusCode::FORBIDDEN, "{uri}: {}", resp.text());
        app.assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");
    }
    // Nada ha cambiado.
    app.login_ok(common::ADMIN, ADMIN_PASSWORD).await;
    let users = app
        .send(Req::get("/api/v1/admin/users").session(&admin))
        .await;
    assert_eq!(users.json()["users"].as_array().map(Vec::len), Some(2));

    // Sin sesión: 401.
    let resp = app.send(Req::get("/api/v1/admin/users")).await;
    app.assert_error(&resp, StatusCode::UNAUTHORIZED, "UNAUTHENTICATED");
}

// --- Alta y validaciones ----------------------------------------------------------

#[tokio::test]
async fn create_user_validates_input() {
    let app = TestApp::new().await;
    let admin = app.setup_admin().await;
    let create = |username: &str, password: &str| {
        Req::post("/api/v1/admin/users")
            .session(&admin)
            .json(json!({ "username": username, "password": password, "role": "user" }))
    };

    let long_name = "x".repeat(65);
    let long_password = "x".repeat(1025);
    for (username, password) in [
        ("josé", PASSWORD),
        ("ana lopez", PASSWORD),
        (" ana", PASSWORD),
        ("a/b", PASSWORD),
        ("", PASSWORD),
        (long_name.as_str(), PASSWORD),
        ("ana", "1234567"),
        ("ana", long_password.as_str()),
    ] {
        let resp = app.send(create(username, password)).await;
        app.assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
    }

    // Límites válidos: 64 caracteres de nombre; 8 y 1024 de contraseña.
    let max_name = "y".repeat(64);
    let max_password = "x".repeat(1024);
    for (username, password) in [
        ("Ana.Lopez_1-b", "12345678"),
        (max_name.as_str(), max_password.as_str()),
    ] {
        let resp = app.send(create(username, password)).await;
        assert_eq!(resp.status, StatusCode::CREATED, "{}", resp.text());
    }

    // Duplicado sin distinguir mayúsculas.
    let resp = app.send(create("ANA.LOPEZ_1-B", PASSWORD)).await;
    app.assert_error(&resp, StatusCode::CONFLICT, "CONFLICT");
    let resp = app.send(create("Admin", PASSWORD)).await;
    app.assert_error(&resp, StatusCode::CONFLICT, "CONFLICT");

    // Rol desconocido o campos extra.
    let resp = app
        .send(
            Req::post("/api/v1/admin/users")
                .session(&admin)
                .json(json!({ "username": "eva", "password": PASSWORD, "role": "root" })),
        )
        .await;
    assert_eq!(resp.status, StatusCode::BAD_REQUEST);
    assert_eq!(resp.error_code(), "INVALID_INPUT");
}

#[tokio::test]
async fn create_get_patch_and_delete_user() {
    let app = TestApp::new().await;
    let admin = app.setup_admin().await;
    let shares = app.share_ids(&admin).await;
    let peliculas = shares["peliculas"].clone();

    let resp = app
        .send(
            Req::post("/api/v1/admin/users")
                .session(&admin)
                .json(json!({
                    "username": "Ana",
                    "password": PASSWORD,
                    "role": "user",
                    "permissions": [{ "share_id": peliculas, "level": "view" }],
                })),
        )
        .await;
    assert_eq!(resp.status, StatusCode::CREATED, "{}", resp.text());
    let body = resp.json();
    assert_eq!(body["username"], "Ana");
    assert_eq!(body["role"], "user");
    assert!(body.get("password").is_none() && body.get("password_hash").is_none());
    let id = body["id"].as_str().expect("id").to_owned();
    assert!(!resp.text().contains("argon2"));

    let resp = app.send(Req::get(&user_url(&id)).session(&admin)).await;
    assert_eq!(resp.status, StatusCode::OK);
    let got = resp.json();
    assert_eq!(got["username"], "Ana");
    assert_eq!(
        got["permissions"],
        json!([{ "share_id": peliculas, "level": "view" }])
    );
    for field in ["created_at", "updated_at"] {
        assert!(got[field].is_string(), "{field}");
    }

    // La nueva usuaria inicia sesión con el nombre en cualquier caja.
    let ana = app.login_ok("ana", PASSWORD).await;
    assert_eq!(ana.user_id, id);

    let resp = app
        .send(
            Req::patch(&user_url(&id))
                .session(&admin)
                .json(json!({ "username": "ana.b", "role": "admin" })),
        )
        .await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    assert_eq!(resp.json()["username"], "ana.b");
    assert_eq!(resp.json()["role"], "admin");
    // El cambio de rol se aplica a la sesión existente.
    let me = app.send(Req::get("/api/v1/me").session(&ana)).await;
    assert_eq!(me.json()["role"], "admin");
    assert_eq!(me.json()["username"], "ana.b");

    // Validaciones del PATCH.
    let resp = app
        .send(
            Req::patch(&user_url(&id))
                .session(&admin)
                .json(json!({ "username": "josé" })),
        )
        .await;
    app.assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
    let resp = app
        .send(
            Req::patch(&user_url(&id))
                .session(&admin)
                .json(json!({ "username": "ADMIN" })),
        )
        .await;
    app.assert_error(&resp, StatusCode::CONFLICT, "CONFLICT");

    let resp = app.send(Req::delete(&user_url(&id)).session(&admin)).await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT);
    let resp = app.send(Req::get(&user_url(&id)).session(&admin)).await;
    app.assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
}

#[tokio::test]
async fn unknown_user_id_is_not_found() {
    let app = TestApp::new().await;
    let admin = app.setup_admin().await;
    let url = user_url("no-existe");
    let routes = [
        Req::get(&url),
        Req::patch(&url).json(json!({ "role": "user" })),
        Req::patch(&url).json(json!({ "username": "nuevo" })),
        Req::delete(&url),
        Req::put(&format!("{url}/password")).json(json!({ "password": PASSWORD })),
        Req::put(&permissions_url("no-existe")).json(json!({ "permissions": [] })),
    ];
    for req in routes {
        let uri = req.uri().to_owned();
        let resp = app.send(req.session(&admin)).await;
        assert_eq!(resp.status, StatusCode::NOT_FOUND, "{uri}: {}", resp.text());
        app.assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
    }
}

// --- Último admin -----------------------------------------------------------------

#[tokio::test]
async fn last_admin_cannot_be_deleted_or_demoted() {
    let app = TestApp::new().await;
    let admin = app.setup_admin().await;
    let admin_url = user_url(&admin.user_id);

    let resp = app.send(Req::delete(&admin_url).session(&admin)).await;
    app.assert_error(&resp, StatusCode::CONFLICT, "CONFLICT");
    let resp = app
        .send(
            Req::patch(&admin_url)
                .session(&admin)
                .json(json!({ "role": "user" })),
        )
        .await;
    app.assert_error(&resp, StatusCode::CONFLICT, "CONFLICT");
    // Un PATCH rechazado no aplica tampoco el cambio de nombre.
    let resp = app
        .send(
            Req::patch(&admin_url)
                .session(&admin)
                .json(json!({ "username": "jefa", "role": "user" })),
        )
        .await;
    assert_eq!(resp.status, StatusCode::CONFLICT);
    let me = app.send(Req::get("/api/v1/me").session(&admin)).await;
    assert_eq!(me.json()["role"], "admin");
    assert_eq!(me.json()["username"], common::ADMIN);

    // Con otro admin sí se puede degradar y borrar al primero.
    let second = app
        .create_user(&admin, "segunda", PASSWORD, "admin", json!([]))
        .await;
    let resp = app
        .send(
            Req::patch(&admin_url)
                .session(&admin)
                .json(json!({ "role": "user" })),
        )
        .await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    assert_eq!(resp.json()["role"], "user");

    let segunda = app.login_ok("segunda", PASSWORD).await;
    // Ahora `segunda` es la última admin.
    let resp = app
        .send(Req::delete(&user_url(&second)).session(&segunda))
        .await;
    assert_eq!(resp.status, StatusCode::CONFLICT);
    let resp = app.send(Req::delete(&admin_url).session(&segunda)).await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT);
    assert_eq!(app.me_status(&admin).await, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn admin_can_delete_another_admin() {
    let app = TestApp::new().await;
    let admin = app.setup_admin().await;
    let second = app
        .create_user(&admin, "segunda", PASSWORD, "admin", json!([]))
        .await;
    let resp = app
        .send(Req::delete(&user_url(&second)).session(&admin))
        .await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT);
    // Y ahora vuelve a ser la última.
    let resp = app
        .send(Req::delete(&user_url(&admin.user_id)).session(&admin))
        .await;
    assert_eq!(resp.status, StatusCode::CONFLICT);
}

#[tokio::test]
async fn deleting_user_revokes_sessions_and_tokens() {
    let app = TestApp::new().await;
    let admin = app.setup_admin().await;
    let id = app
        .create_user(&admin, "ana", PASSWORD, "user", json!([]))
        .await;
    let ana = app.login_ok("ana", PASSWORD).await;
    let resp = app
        .send(
            Req::post("/api/v1/me/tokens")
                .session(&ana)
                .json(json!({ "name": "agente" })),
        )
        .await;
    let secret = resp.json()["token"].as_str().expect("token").to_owned();
    tokens::authenticate(&app.state, &secret)
        .await
        .expect("token válido");

    let resp = app.send(Req::delete(&user_url(&id)).session(&admin)).await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT);

    assert_eq!(app.me_status(&ana).await, StatusCode::UNAUTHORIZED);
    let error = tokens::authenticate(&app.state, &secret)
        .await
        .expect_err("token revocado");
    assert_eq!(error.code, discodrilo::error::ErrorCode::Unauthenticated);
    assert_eq!(
        app.login("ana", PASSWORD).await.status,
        StatusCode::UNAUTHORIZED
    );
    // El nombre queda libre.
    app.create_user(&admin, "ana", PASSWORD, "user", json!([]))
        .await;
}

// --- Matriz de permisos -----------------------------------------------------------

#[tokio::test]
async fn permission_matrix_is_replaced_atomically() {
    let app = TestApp::new().await;
    let admin = app.setup_admin().await;
    let shares = app.share_ids(&admin).await;
    let (peliculas, archivos) = (shares["peliculas"].clone(), shares["archivos"].clone());
    let id = app
        .create_user(&admin, "ana", PASSWORD, "user", json!([]))
        .await;
    let put = |permissions: Value| {
        Req::put(&permissions_url(&id))
            .session(&admin)
            .json(json!({ "permissions": permissions }))
    };

    let resp = app
        .send(put(json!([
            { "share_id": peliculas, "level": "view" },
            { "share_id": archivos, "level": "edit" },
        ])))
        .await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT, "{}", resp.text());
    let expected = sorted(vec![
        (peliculas.clone(), "view".to_owned()),
        (archivos.clone(), "edit".to_owned()),
    ]);
    assert_eq!(permissions_of(&app, &admin, &id).await, expected);

    // Share desconocido o repetido: 400 y la matriz no cambia.
    let resp = app
        .send(put(json!([
            { "share_id": peliculas, "level": "edit" },
            { "share_id": "desconocido", "level": "view" },
        ])))
        .await;
    app.assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
    let resp = app
        .send(put(json!([
            { "share_id": archivos, "level": "view" },
            { "share_id": archivos, "level": "edit" },
        ])))
        .await;
    app.assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
    let resp = app
        .send(put(json!([{ "share_id": archivos, "level": "owner" }])))
        .await;
    assert_eq!(resp.status, StatusCode::BAD_REQUEST);
    assert_eq!(permissions_of(&app, &admin, &id).await, expected);

    // Sustitución completa: lo no enviado desaparece; `none` equivale a quitar.
    let resp = app
        .send(put(json!([
            { "share_id": peliculas, "level": "none" },
            { "share_id": archivos, "level": "view" },
        ])))
        .await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT);
    assert_eq!(
        permissions_of(&app, &admin, &id).await,
        vec![(archivos.clone(), "view".to_owned())]
    );

    let resp = app.send(put(json!([]))).await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT);
    assert!(permissions_of(&app, &admin, &id).await.is_empty());

    // Sin CSRF no se aplica.
    let resp = app
        .send(
            Req::put(&permissions_url(&id))
                .cookie(&admin.token)
                .json(json!({ "permissions": [{ "share_id": archivos, "level": "edit" }] })),
        )
        .await;
    assert_eq!(resp.status, StatusCode::FORBIDDEN);
    assert!(permissions_of(&app, &admin, &id).await.is_empty());
}

#[tokio::test]
async fn create_user_with_invalid_matrix_creates_nothing() {
    let app = TestApp::new().await;
    let admin = app.setup_admin().await;
    let resp = app
        .send(
            Req::post("/api/v1/admin/users")
                .session(&admin)
                .json(json!({
                    "username": "ana",
                    "password": PASSWORD,
                    "role": "user",
                    "permissions": [{ "share_id": "desconocido", "level": "view" }],
                })),
        )
        .await;
    app.assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
    let users = app
        .send(Req::get("/api/v1/admin/users").session(&admin))
        .await;
    assert_eq!(users.json()["users"].as_array().map(Vec::len), Some(1));
}

#[tokio::test]
async fn user_list_shows_permission_counts() {
    let app = TestApp::new().await;
    let admin = app.setup_admin().await;
    let shares = app.share_ids(&admin).await;
    app.create_user(
        &admin,
        "ana",
        PASSWORD,
        "user",
        json!([
            { "share_id": shares["peliculas"], "level": "view" },
            { "share_id": shares["archivos"], "level": "edit" },
        ]),
    )
    .await;
    app.create_user(
        &admin,
        "luis",
        PASSWORD,
        "user",
        json!([
            { "share_id": shares["peliculas"], "level": "view" },
            { "share_id": shares["archivos"], "level": "none" },
        ]),
    )
    .await;

    let resp = app
        .send(Req::get("/api/v1/admin/users").session(&admin))
        .await;
    assert_eq!(resp.status, StatusCode::OK);
    let body = resp.json();
    let users = body["users"].as_array().expect("usuarios");
    let find = |name: &str| {
        users
            .iter()
            .find(|u| u["username"] == name)
            .unwrap_or_else(|| panic!("{name} en la lista"))
            .clone()
    };
    assert_eq!(find("ana")["permissions"], json!({ "view": 1, "edit": 1 }));
    assert_eq!(find("luis")["permissions"], json!({ "view": 1, "edit": 0 }));
    assert_eq!(
        find(common::ADMIN)["permissions"],
        json!({ "view": 0, "edit": 0 })
    );
    assert_eq!(find(common::ADMIN)["role"], "admin");
    assert!(!resp.text().contains("argon2"));
}

// --- Shares -----------------------------------------------------------------------

#[tokio::test]
async fn admin_share_list_excludes_hidden_folders() {
    let app = TestApp::new().await;
    let admin = app.setup_admin().await;
    let resp = app
        .send(Req::get("/api/v1/admin/shares").session(&admin))
        .await;
    assert_eq!(resp.status, StatusCode::OK);
    let body = resp.json();
    let shares = body["shares"].as_array().expect("shares");
    let names: Vec<_> = shares.iter().map(|s| s["name"].clone()).collect();
    assert_eq!(names, [json!("archivos"), json!("peliculas")]);
    for share in shares {
        assert_eq!(share["available"], true);
        assert_eq!(share["read_only"], false);
        assert!(share["id"].is_string() && share["last_seen_at"].is_string());
    }
    assert!(!resp.text().contains(&*app.shares_dir().to_string_lossy()));
}

#[tokio::test]
async fn absent_share_keeps_id_and_permissions() {
    let app = TestApp::new().await;
    let admin = app.setup_admin().await;
    std::fs::create_dir(app.shares_dir().join("fotos")).expect("crea share");
    let app = app.restart().await;
    let resp = app.add_share(&admin, "fotos", "").await;
    assert_eq!(resp.status, StatusCode::CREATED);
    let fotos = resp.json()["id"].as_str().expect("id").to_owned();
    let id = app
        .create_user(
            &admin,
            "ana",
            PASSWORD,
            "user",
            json!([{ "share_id": fotos, "level": "edit" }]),
        )
        .await;
    let ana = app.login_ok("ana", PASSWORD).await;

    // Desaparece la carpeta: el share sigue listado como no disponible.
    let app = app
        .restart_with(|dir| std::fs::remove_dir(dir.join("fotos")).expect("borra share"))
        .await;
    let resp = app
        .send(Req::get("/api/v1/admin/shares").session(&admin))
        .await;
    let body = resp.json();
    let entry = body["shares"]
        .as_array()
        .expect("shares")
        .iter()
        .find(|s| s["name"] == "fotos")
        .expect("share ausente listado")
        .clone();
    assert_eq!(entry["id"], fotos.as_str());
    assert_eq!(entry["available"], false);
    assert_eq!(
        permissions_of(&app, &admin, &id).await,
        vec![(fotos.clone(), "edit".to_owned())]
    );
    // El usuario no ve shares ausentes.
    let visible = app.send(Req::get("/api/v1/shares").session(&ana)).await;
    assert_eq!(visible.json()["shares"], json!([]));
    // Un share ausente sigue siendo válido en la matriz.
    let resp = app
        .send(
            Req::put(&permissions_url(&id))
                .session(&admin)
                .json(json!({ "permissions": [{ "share_id": fotos, "level": "edit" }] })),
        )
        .await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT);

    // Reaparece: mismo id y mismos permisos.
    std::fs::create_dir(app.shares_dir().join("fotos")).expect("recrea share");
    let app = app.restart().await;
    let shares = app.share_ids(&admin).await;
    assert_eq!(shares["fotos"], fotos);
    let resp = app
        .send(Req::get("/api/v1/admin/shares").session(&admin))
        .await;
    let available = resp.json()["shares"]
        .as_array()
        .expect("shares")
        .iter()
        .find(|s| s["name"] == "fotos")
        .map(|s| s["available"].clone());
    assert_eq!(available, Some(json!(true)));
    let visible = app.send(Req::get("/api/v1/shares").session(&ana)).await;
    assert_eq!(
        visible.json()["shares"][0]["id"],
        fotos.as_str(),
        "{}",
        visible.text()
    );
    assert_eq!(visible.json()["shares"][0]["access"], "edit");
}

#[tokio::test]
async fn users_see_only_shares_with_access() {
    let app = TestApp::new().await;
    let admin = app.setup_admin().await;
    let shares = app.share_ids(&admin).await;
    app.create_user(
        &admin,
        "ana",
        PASSWORD,
        "user",
        json!([{ "share_id": shares["peliculas"], "level": "view" }]),
    )
    .await;
    let luis_id = app
        .create_user(&admin, "luis", PASSWORD, "user", json!([]))
        .await;
    let ana = app.login_ok("ana", PASSWORD).await;
    let luis = app.login_ok("luis", PASSWORD).await;

    let resp = app.send(Req::get("/api/v1/shares").session(&ana)).await;
    assert_eq!(resp.status, StatusCode::OK);
    let body = resp.json();
    let list = body["shares"].as_array().expect("shares");
    assert_eq!(list.len(), 1);
    assert_eq!(list[0]["name"], "peliculas");
    assert_eq!(list[0]["id"], shares["peliculas"].as_str());
    assert_eq!(list[0]["access"], "view");
    assert_eq!(list[0]["read_only"], false);
    assert!(list[0].get("free_bytes").is_some());
    assert!(list[0]["low_space"].is_boolean());

    let resp = app.send(Req::get("/api/v1/shares").session(&luis)).await;
    assert_eq!(resp.json()["shares"], json!([]));

    // Los permisos se consultan en cada petición.
    let resp =
        app.send(Req::put(&permissions_url(&luis_id)).session(&admin).json(
            json!({ "permissions": [
                    { "share_id": shares["archivos"], "level": "edit" }
                ] }),
        ))
        .await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT);
    let resp = app.send(Req::get("/api/v1/shares").session(&luis)).await;
    let body = resp.json();
    assert_eq!(body["shares"].as_array().map(Vec::len), Some(1));
    assert_eq!(body["shares"][0]["name"], "archivos");
    assert_eq!(body["shares"][0]["access"], "edit");

    // El admin ve todos los disponibles con `edit`; nunca los ocultos.
    let resp = app.send(Req::get("/api/v1/shares").session(&admin)).await;
    let body = resp.json();
    let list = body["shares"].as_array().expect("shares");
    let names: Vec<_> = list.iter().map(|s| s["name"].clone()).collect();
    assert_eq!(names, [json!("archivos"), json!("peliculas")]);
    assert!(list.iter().all(|s| s["access"] == "edit"));
    assert!(!resp.text().contains(".oculto"));

    let resp = app.send(Req::get("/api/v1/shares")).await;
    app.assert_error(&resp, StatusCode::UNAUTHORIZED, "UNAUTHENTICATED");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn concurrent_demotions_keep_one_admin() {
    let app = TestApp::new().await;
    let first = app.setup_admin().await;
    let second_id = app
        .create_user(&first, "segunda", PASSWORD, "admin", json!([]))
        .await;
    let second = app.login_ok("segunda", PASSWORD).await;
    // Cada admin degrada al otro a la vez: solo uno de los dos cambios puede aplicarse.
    let demote = |by: &Session, target: &str| {
        app.send(
            Req::patch(&user_url(target))
                .session(by)
                .json(json!({ "role": "user" })),
        )
    };
    let (a, b) = tokio::join!(demote(&first, &second_id), demote(&second, &first.user_id));
    let mut statuses = [a.status, b.status];
    statuses.sort();
    // El perdedor recibe 409 (último admin) o, si el cambio del otro ya estaba
    // aplicado al leer su sesión, 403 porque ya no es admin.
    assert_eq!(statuses[0], StatusCode::OK, "{statuses:?}");
    assert!(
        matches!(statuses[1], StatusCode::CONFLICT | StatusCode::FORBIDDEN),
        "{statuses:?}"
    );
    let users = app
        .send(
            Req::get("/api/v1/admin/users").session(if a.status == StatusCode::OK {
                &first
            } else {
                &second
            }),
        )
        .await;
    let admins = users.json()["users"]
        .as_array()
        .expect("usuarios")
        .iter()
        .filter(|u| u["role"] == "admin")
        .count();
    assert_eq!(admins, 1);
}

#[tokio::test]
async fn shares_are_listed_ignoring_case_and_accents() {
    // Sin plegar, «Zeta» y «Ébano» irían antes o después de todas las minúsculas.
    let new = ["Zeta", "documentos", "Ébano", "Ezequiel"];
    let app = TestApp::new()
        .await
        .restart_with(|root| {
            for name in new {
                std::fs::create_dir(root.join(name)).expect("crea share");
            }
        })
        .await;
    let admin = app.setup_admin().await;
    for name in new {
        let resp = app.add_share(&admin, name, "").await;
        assert_eq!(resp.status, StatusCode::CREATED);
    }
    let expected = [
        "archivos",
        "documentos",
        "Ébano",
        "Ezequiel",
        "peliculas",
        "Zeta",
    ];
    for uri in ["/api/v1/shares", "/api/v1/admin/shares"] {
        let resp = app.send(Req::get(uri).session(&admin)).await;
        let names: Vec<String> = resp.json()["shares"]
            .as_array()
            .expect("shares")
            .iter()
            .map(|s| s["name"].as_str().expect("nombre").to_owned())
            .collect();
        assert_eq!(names, expected, "{uri}");
    }
}
