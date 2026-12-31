//! Fase 1: primer arranque (RF-1, ADR 0010), login con bloqueo (RF-2, ADR 0013),
//! CSRF (ADR 0018), sesiones (ADR 0023) y cambio/restablecimiento de contraseña
//! (RF-2, ADR 0010, ADR 0015).

mod common;

use axum::http::StatusCode;
use common::{Req, TestApp, ADMIN, ADMIN_PASSWORD};
use discodrilo::auth::tokens;
use serde_json::{json, Value};
use time::Duration;

const ANA_PASSWORD: &str = "contraseña-de-ana";

// --- Primer arranque -------------------------------------------------------------

#[tokio::test]
async fn setup_status_is_required_until_first_admin() {
    let app = TestApp::new().await;
    let resp = app.send(Req::get("/api/v1/setup/status")).await;
    assert_eq!(resp.status, StatusCode::OK);
    assert_eq!(resp.json(), json!({ "setup_required": true }));

    app.setup_admin().await;
    let resp = app.send(Req::get("/api/v1/setup/status")).await;
    assert_eq!(resp.json(), json!({ "setup_required": false }));
}

#[tokio::test]
async fn every_other_route_requires_setup() {
    let app = TestApp::new().await;
    let routes = [
        Req::post("/api/v1/auth/login")
            .pre_session_csrf()
            .json(json!({ "username": "x", "password": "12345678" })),
        Req::post("/api/v1/auth/logout").pre_session_csrf(),
        Req::get("/api/v1/me"),
        Req::put("/api/v1/me/password").pre_session_csrf(),
        Req::get("/api/v1/me/tokens"),
        Req::post("/api/v1/me/tokens").pre_session_csrf(),
        Req::delete("/api/v1/me/tokens/abc").pre_session_csrf(),
        Req::get("/api/v1/admin/users"),
        Req::post("/api/v1/admin/users").pre_session_csrf(),
        Req::get("/api/v1/admin/users/abc"),
        Req::patch("/api/v1/admin/users/abc").pre_session_csrf(),
        Req::delete("/api/v1/admin/users/abc").pre_session_csrf(),
        Req::put("/api/v1/admin/users/abc/password").pre_session_csrf(),
        Req::put("/api/v1/admin/users/abc/permissions").pre_session_csrf(),
        Req::get("/api/v1/admin/shares"),
        Req::get("/api/v1/shares"),
    ];
    for req in routes {
        let uri = req.uri().to_owned();
        let resp = app.send(req).await;
        assert_eq!(resp.status, StatusCode::CONFLICT, "{uri}");
        app.assert_error(&resp, StatusCode::CONFLICT, "SETUP_REQUIRED");
    }
}

#[tokio::test]
async fn setup_creates_admin_with_session() {
    let app = TestApp::new().await;
    let resp = app
        .send(
            Req::post("/api/v1/setup")
                .pre_session_csrf()
                .json(json!({ "username": "Admin", "password": ADMIN_PASSWORD })),
        )
        .await;
    assert_eq!(resp.status, StatusCode::CREATED, "{}", resp.text());
    let body = resp.json();
    assert_eq!(body["username"], "Admin");
    assert_eq!(body["role"], "admin");
    for field in ["id", "csrf_token", "session_expires_at"] {
        assert!(
            body[field].as_str().is_some_and(|v| !v.is_empty()),
            "{field}"
        );
    }
    assert_eq!(body["session_expires_at"], "2027-01-05T12:00:00.000Z");
    let cookie = resp.session_set_cookie().expect("cookie de sesión");
    assert!(cookie.contains("HttpOnly"));
    assert!(cookie.contains("SameSite=Lax"));
    assert!(cookie.contains("Path=/"));

    // La sesión creada funciona.
    let session = resp.session();
    let me = app.send(Req::get("/api/v1/me").session(&session)).await;
    assert_eq!(me.status, StatusCode::OK);
    assert_eq!(me.json()["id"], body["id"]);
}

#[tokio::test]
async fn second_setup_conflicts() {
    let app = TestApp::new().await;
    app.setup_admin().await;
    let resp = app
        .send(
            Req::post("/api/v1/setup")
                .pre_session_csrf()
                .json(json!({ "username": "otro", "password": "otra-contraseña" })),
        )
        .await;
    app.assert_error(&resp, StatusCode::CONFLICT, "CONFLICT");
    // El intruso no puede entrar.
    let login = app.login("otro", "otra-contraseña").await;
    assert_eq!(login.status, StatusCode::UNAUTHORIZED);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn concurrent_setups_create_exactly_one_admin() {
    let app = TestApp::new().await;
    let attempt = |name: &'static str| {
        app.send(
            Req::post("/api/v1/setup")
                .pre_session_csrf()
                .json(json!({ "username": name, "password": ADMIN_PASSWORD })),
        )
    };
    let (a, b, c) = tokio::join!(attempt("uno"), attempt("dos"), attempt("tres"));
    let statuses = [a.status, b.status, c.status];
    let created = statuses
        .iter()
        .filter(|s| **s == StatusCode::CREATED)
        .count();
    assert_eq!(created, 1, "{statuses:?}");
    assert_eq!(
        statuses
            .iter()
            .filter(|s| **s == StatusCode::CONFLICT)
            .count(),
        2,
        "{statuses:?}"
    );

    let winner = [a, b, c]
        .into_iter()
        .find(|r| r.status == StatusCode::CREATED)
        .expect("un setup gana")
        .session();
    let users = app
        .send(Req::get("/api/v1/admin/users").session(&winner))
        .await;
    assert_eq!(users.json()["users"].as_array().map(Vec::len), Some(1));
}

#[tokio::test]
async fn setup_requires_pre_session_csrf() {
    let app = TestApp::new().await;
    let body = || json!({ "username": ADMIN, "password": ADMIN_PASSWORD });

    let missing = app.send(Req::post("/api/v1/setup").json(body())).await;
    app.assert_error(&missing, StatusCode::FORBIDDEN, "FORBIDDEN");

    let empty = app
        .send(Req::post("/api/v1/setup").csrf("  ").json(body()))
        .await;
    assert_eq!(empty.status, StatusCode::FORBIDDEN);

    let cross_site = app
        .send(
            Req::post("/api/v1/setup")
                .pre_session_csrf()
                .header("sec-fetch-site", "cross-site")
                .json(body()),
        )
        .await;
    assert_eq!(cross_site.status, StatusCode::FORBIDDEN);

    let foreign_origin = app
        .send(
            Req::post("/api/v1/setup")
                .pre_session_csrf()
                .header("host", "nas.local:8080")
                .header("origin", "https://malo.example")
                .json(body()),
        )
        .await;
    assert_eq!(foreign_origin.status, StatusCode::FORBIDDEN);

    // Nada de lo anterior ha creado el admin.
    let status = app.send(Req::get("/api/v1/setup/status")).await;
    assert_eq!(status.json()["setup_required"], true);

    // Mismo origen y `Sec-Fetch-Site: same-origin` se aceptan.
    let ok = app
        .send(
            Req::post("/api/v1/setup")
                .pre_session_csrf()
                .header("host", "nas.local:8080")
                .header("origin", "http://nas.local:8080")
                .header("sec-fetch-site", "same-origin")
                .json(body()),
        )
        .await;
    assert_eq!(ok.status, StatusCode::CREATED, "{}", ok.text());
}

#[tokio::test]
async fn setup_validates_input() {
    let app = TestApp::new().await;
    for (username, password) in [
        ("josé", ADMIN_PASSWORD),
        ("con espacio", ADMIN_PASSWORD),
        ("", ADMIN_PASSWORD),
        (ADMIN, "corta"),
    ] {
        let resp = app
            .send(
                Req::post("/api/v1/setup")
                    .pre_session_csrf()
                    .json(json!({ "username": username, "password": password })),
            )
            .await;
        app.assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
    }
}

// --- Login y bloqueo --------------------------------------------------------------

#[tokio::test]
async fn login_errors_do_not_reveal_whether_user_exists() {
    let app = TestApp::new().await;
    app.setup_admin().await;
    let wrong = app.login(ADMIN, "contraseña-mala").await;
    app.assert_error(&wrong, StatusCode::UNAUTHORIZED, "UNAUTHENTICATED");
    let missing = app.login("nadie", "contraseña-mala").await;
    app.assert_error(&missing, StatusCode::UNAUTHORIZED, "UNAUTHENTICATED");
    assert_eq!(
        wrong.json()["error"]["message"],
        missing.json()["error"]["message"]
    );
    assert!(wrong.session_set_cookie().is_none());
}

#[tokio::test]
async fn login_is_case_insensitive_and_sets_cookie() {
    let app = TestApp::new().await;
    app.setup_admin().await;
    let resp = app.login("ADMIN", ADMIN_PASSWORD).await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    let body = resp.json();
    assert_eq!(body["username"], ADMIN);
    assert_eq!(body["role"], "admin");
    let cookie = resp.session_set_cookie().expect("cookie");
    assert!(cookie.contains("HttpOnly"));
    assert!(cookie.contains("SameSite=Lax"));
    assert!(cookie.contains("Path=/"));
    assert!(!cookie.contains("Secure"), "HTTP sin proxy: {cookie}");
    // La contraseña sí distingue mayúsculas.
    let resp = app.login(ADMIN, &ADMIN_PASSWORD.to_uppercase()).await;
    assert_eq!(resp.status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn login_requires_pre_session_csrf() {
    let app = TestApp::new().await;
    app.setup_admin().await;
    let body = json!({ "username": ADMIN, "password": ADMIN_PASSWORD });
    let resp = app
        .send(Req::post("/api/v1/auth/login").json(body.clone()))
        .await;
    app.assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");
    let resp = app
        .send(
            Req::post("/api/v1/auth/login")
                .pre_session_csrf()
                .header("sec-fetch-site", "cross-site")
                .json(body),
        )
        .await;
    assert_eq!(resp.status, StatusCode::FORBIDDEN);
}

async fn fail_login_times(app: &TestApp, base: impl Fn() -> Req, times: usize) -> Vec<StatusCode> {
    let mut statuses = Vec::new();
    for _ in 0..times {
        statuses.push(
            app.login_from(ADMIN, "contraseña-mala", base())
                .await
                .status,
        );
    }
    statuses
}

#[tokio::test]
async fn five_failures_lock_user_and_ip_for_one_minute() {
    let app = TestApp::new().await;
    app.setup_admin().await;
    let login = || Req::post("/api/v1/auth/login");

    let statuses = fail_login_times(&app, login, 4).await;
    assert!(statuses.iter().all(|s| *s == StatusCode::UNAUTHORIZED));
    let fifth = app.login(ADMIN, "contraseña-mala").await;
    app.assert_error(&fifth, StatusCode::TOO_MANY_REQUESTS, "LOGIN_LOCKED");
    assert_eq!(fifth.header("retry-after"), Some("60"));

    // Bloqueado incluso con la contraseña correcta.
    let correct = app.login(ADMIN, ADMIN_PASSWORD).await;
    app.assert_error(&correct, StatusCode::TOO_MANY_REQUESTS, "LOGIN_LOCKED");
    assert!(correct.session_set_cookie().is_none());
    // La clave es el usuario normalizado.
    let upper = app.login("Admin", ADMIN_PASSWORD).await;
    assert_eq!(upper.status, StatusCode::TOO_MANY_REQUESTS);

    // La misma cuenta desde otra IP sigue funcionando.
    let other_ip = app
        .login_from(
            ADMIN,
            ADMIN_PASSWORD,
            Req::post("/api/v1/auth/login").peer_ip("192.168.1.99"),
        )
        .await;
    assert_eq!(other_ip.status, StatusCode::OK);

    // Otro usuario desde la misma IP no está bloqueado.
    let other_user = app.login("nadie", "contraseña-mala").await;
    assert_eq!(other_user.status, StatusCode::UNAUTHORIZED);

    app.advance(Duration::seconds(30));
    let still = app.login(ADMIN, ADMIN_PASSWORD).await;
    assert_eq!(still.status, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(still.header("retry-after"), Some("30"));

    app.advance(Duration::seconds(30));
    let after = app.login(ADMIN, ADMIN_PASSWORD).await;
    assert_eq!(after.status, StatusCode::OK, "{}", after.text());
}

#[tokio::test]
async fn successful_login_resets_failure_counter() {
    let app = TestApp::new().await;
    app.setup_admin().await;
    fail_login_times(&app, || Req::post("/api/v1/auth/login"), 4).await;
    app.login_ok(ADMIN, ADMIN_PASSWORD).await;
    let statuses = fail_login_times(&app, || Req::post("/api/v1/auth/login"), 4).await;
    assert!(statuses.iter().all(|s| *s == StatusCode::UNAUTHORIZED));
}

#[tokio::test]
async fn untrusted_forwarded_for_is_ignored() {
    let app = TestApp::new().await;
    app.setup_admin().await;
    // Cada intento dice venir de otra IP, pero el socket no es un proxy de confianza.
    let mut n = 0;
    for _ in 0..5 {
        n += 1;
        app.login_from(
            ADMIN,
            "contraseña-mala",
            Req::post("/api/v1/auth/login").header("x-forwarded-for", &format!("10.9.9.{n}")),
        )
        .await;
    }
    let resp = app
        .login_from(
            ADMIN,
            ADMIN_PASSWORD,
            Req::post("/api/v1/auth/login").header("x-forwarded-for", "10.9.9.200"),
        )
        .await;
    assert_eq!(resp.status, StatusCode::TOO_MANY_REQUESTS);
    // Tampoco se acepta `X-Forwarded-Proto` de un cliente cualquiera.
    app.advance(Duration::seconds(61));
    let resp = app
        .login_from(
            ADMIN,
            ADMIN_PASSWORD,
            Req::post("/api/v1/auth/login").header("x-forwarded-proto", "https"),
        )
        .await;
    assert_eq!(resp.status, StatusCode::OK);
    let cookie = resp.session_set_cookie().expect("cookie");
    assert!(!cookie.contains("Secure"), "{cookie}");
}

#[tokio::test]
async fn trusted_proxy_forwards_client_ip_and_scheme() {
    const PROXY: &str = "10.0.0.1";
    let app = TestApp::with_env(&[("TRUSTED_PROXIES", PROXY)]).await;
    app.setup_admin().await;
    let via_proxy = |client: &str| {
        Req::post("/api/v1/auth/login")
            .peer_ip(PROXY)
            .header("x-forwarded-for", client)
    };

    let statuses = fail_login_times(&app, || via_proxy("203.0.113.7"), 5).await;
    assert_eq!(statuses[4], StatusCode::TOO_MANY_REQUESTS);
    let locked = app
        .login_from(ADMIN, ADMIN_PASSWORD, via_proxy("203.0.113.7"))
        .await;
    assert_eq!(locked.status, StatusCode::TOO_MANY_REQUESTS);

    // Otro cliente detrás del mismo proxy no está bloqueado.
    let other = app
        .login_from(ADMIN, ADMIN_PASSWORD, via_proxy("203.0.113.8"))
        .await;
    assert_eq!(other.status, StatusCode::OK);
    assert!(!other
        .session_set_cookie()
        .expect("cookie")
        .contains("Secure"));

    // Un proxy que añade su propia línea no deja al cliente elegir su IP con otra:
    // cambiarla no esquiva el bloqueo.
    let forged = app
        .login_from(
            ADMIN,
            ADMIN_PASSWORD,
            via_proxy("203.0.113.99").header("x-forwarded-for", "203.0.113.7"),
        )
        .await;
    assert_eq!(forged.status, StatusCode::TOO_MANY_REQUESTS);

    // HTTPS terminado en el proxy de confianza → cookie `Secure`.
    let https = app
        .login_from(
            ADMIN,
            ADMIN_PASSWORD,
            via_proxy("203.0.113.8").header("x-forwarded-proto", "https"),
        )
        .await;
    assert_eq!(https.status, StatusCode::OK);
    let cookie = https.session_set_cookie().expect("cookie");
    assert!(cookie.contains("; Secure"), "{cookie}");
    assert!(cookie.contains("HttpOnly") && cookie.contains("SameSite=Lax"));
}

// --- CSRF -------------------------------------------------------------------------

#[tokio::test]
async fn authenticated_mutations_require_session_csrf() {
    let app = TestApp::new().await;
    let admin = app.setup_admin().await;
    let other = app.login_ok(ADMIN, ADMIN_PASSWORD).await;
    assert_ne!(admin.csrf, other.csrf);
    let token_body = || json!({ "name": "portátil" });

    let missing = app
        .send(
            Req::post("/api/v1/me/tokens")
                .cookie(&admin.token)
                .json(token_body()),
        )
        .await;
    app.assert_error(&missing, StatusCode::FORBIDDEN, "FORBIDDEN");

    let foreign = app
        .send(
            Req::post("/api/v1/me/tokens")
                .cookie(&admin.token)
                .csrf(&other.csrf)
                .json(token_body()),
        )
        .await;
    app.assert_error(&foreign, StatusCode::FORBIDDEN, "FORBIDDEN");

    let logout = app
        .send(Req::post("/api/v1/auth/logout").cookie(&admin.token))
        .await;
    assert_eq!(logout.status, StatusCode::FORBIDDEN);
    assert_eq!(app.me_status(&admin).await, StatusCode::OK);

    // GET no necesita la cabecera.
    let me = app.send(Req::get("/api/v1/me").cookie(&admin.token)).await;
    assert_eq!(me.status, StatusCode::OK);
    assert_eq!(me.json()["csrf_token"], admin.csrf.as_str());

    let ok = app
        .send(
            Req::post("/api/v1/me/tokens")
                .session(&admin)
                .json(token_body()),
        )
        .await;
    assert_eq!(ok.status, StatusCode::CREATED);
}

// --- Sesiones ---------------------------------------------------------------------

#[tokio::test]
async fn me_without_valid_cookie_is_unauthenticated() {
    let app = TestApp::new().await;
    app.setup_admin().await;
    let resp = app.send(Req::get("/api/v1/me")).await;
    app.assert_error(&resp, StatusCode::UNAUTHORIZED, "UNAUTHENTICATED");
    let resp = app.send(Req::get("/api/v1/me").cookie("inventado")).await;
    assert_eq!(resp.status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn logout_closes_session_and_clears_cookie() {
    let app = TestApp::new().await;
    let admin = app.setup_admin().await;
    let other = app.login_ok(ADMIN, ADMIN_PASSWORD).await;
    let resp = app
        .send(Req::post("/api/v1/auth/logout").session(&admin))
        .await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT);
    let cookie = resp.session_set_cookie().expect("borra la cookie");
    assert!(cookie.starts_with("discodrilo_session=;"), "{cookie}");
    assert!(cookie.contains("Max-Age=0"));
    // Las previsualizaciones no quedan en la caché del navegador; solo la caché.
    assert_eq!(resp.header("clear-site-data"), Some("\"cache\""));
    assert_eq!(app.me_status(&admin).await, StatusCode::UNAUTHORIZED);
    // Solo se cierra esa sesión.
    assert_eq!(app.me_status(&other).await, StatusCode::OK);
}

#[tokio::test]
async fn session_expires_after_thirty_days_of_inactivity() {
    let app = TestApp::new().await;
    let admin = app.setup_admin().await;
    app.advance(Duration::days(30) - Duration::seconds(1));
    // Una sesión abierta más tarde tiene su propio vencimiento.
    let other = app.login_ok(ADMIN, ADMIN_PASSWORD).await;
    app.advance(Duration::seconds(2));
    assert_eq!(app.me_status(&admin).await, StatusCode::UNAUTHORIZED);
    assert_eq!(app.me_status(&other).await, StatusCode::OK);
}

#[tokio::test]
async fn session_expires_exactly_after_ttl_without_use() {
    let app = TestApp::new().await;
    let admin = app.setup_admin().await;
    app.advance(Duration::days(30) + Duration::seconds(1));
    let resp = app.send(Req::get("/api/v1/me").session(&admin)).await;
    app.assert_error(&resp, StatusCode::UNAUTHORIZED, "UNAUTHENTICATED");
    assert!(resp.session_set_cookie().is_none());
}

#[tokio::test]
async fn session_is_renewed_at_most_once_per_hour() {
    let app = TestApp::new().await;
    let admin = app.setup_admin().await;

    // Dentro de la primera hora no se renueva.
    app.advance(Duration::minutes(30));
    let resp = app.send(Req::get("/api/v1/me").session(&admin)).await;
    assert_eq!(resp.status, StatusCode::OK);
    assert!(resp.session_set_cookie().is_none());
    assert_eq!(
        resp.json()["session_expires_at"],
        "2027-01-05T12:00:00.000Z"
    );

    // Pasada la hora, se renueva base de datos y cookie.
    app.advance(Duration::minutes(31));
    let resp = app.send(Req::get("/api/v1/me").session(&admin)).await;
    assert_eq!(resp.status, StatusCode::OK);
    let cookie = resp.session_set_cookie().expect("cookie renovada");
    assert_eq!(resp.session_token().as_deref(), Some(admin.token.as_str()));
    assert!(cookie.contains("Max-Age=2592000"), "{cookie}");
    assert!(cookie.contains("HttpOnly") && cookie.contains("SameSite=Lax"));
    assert_eq!(
        resp.json()["session_expires_at"],
        "2027-01-05T13:01:00.000Z"
    );

    // Inmediatamente después no se vuelve a renovar.
    let resp = app.send(Req::get("/api/v1/me").session(&admin)).await;
    assert!(resp.session_set_cookie().is_none());

    // Usada a tiempo sobrevive a los 30 días originales.
    app.advance(Duration::days(29) + Duration::hours(23));
    let resp = app.send(Req::get("/api/v1/me").session(&admin)).await;
    assert_eq!(resp.status, StatusCode::OK);
    assert!(resp.session_set_cookie().is_some());
    app.advance(Duration::days(1));
    assert_eq!(app.me_status(&admin).await, StatusCode::OK);
}

// --- Contraseñas ------------------------------------------------------------------

/// Admin y una usuaria `ana` sin permisos; devuelve la sesión del admin y el id.
async fn admin_and_ana(app: &TestApp) -> (common::Session, String) {
    let admin = app.setup_admin().await;
    let id = app
        .create_user(&admin, "ana", ANA_PASSWORD, "user", json!([]))
        .await;
    (admin, id)
}

async fn create_token(app: &TestApp, session: &common::Session) -> String {
    let resp = app
        .send(
            Req::post("/api/v1/me/tokens")
                .session(session)
                .json(json!({ "name": "cliente MCP" })),
        )
        .await;
    assert_eq!(resp.status, StatusCode::CREATED);
    resp.json()["token"].as_str().expect("secreto").to_owned()
}

fn password_change(current: &str, new: &str) -> Value {
    json!({ "current_password": current, "new_password": new })
}

#[tokio::test]
async fn change_own_password() {
    let app = TestApp::new().await;
    admin_and_ana(&app).await;
    let current = app.login_ok("ana", ANA_PASSWORD).await;
    let other = app.login_ok("ana", ANA_PASSWORD).await;
    let secret = create_token(&app, &current).await;

    let wrong = app
        .send(
            Req::put("/api/v1/me/password")
                .session(&current)
                .json(password_change("contraseña-mala", "nueva-contraseña")),
        )
        .await;
    app.assert_error(&wrong, StatusCode::BAD_REQUEST, "INVALID_INPUT");

    let short = app
        .send(
            Req::put("/api/v1/me/password")
                .session(&current)
                .json(password_change(ANA_PASSWORD, "corta")),
        )
        .await;
    app.assert_error(&short, StatusCode::BAD_REQUEST, "INVALID_INPUT");

    let no_csrf = app
        .send(
            Req::put("/api/v1/me/password")
                .cookie(&current.token)
                .json(password_change(ANA_PASSWORD, "nueva-contraseña")),
        )
        .await;
    assert_eq!(no_csrf.status, StatusCode::FORBIDDEN);

    // Nada ha cambiado todavía.
    assert_eq!(app.me_status(&other).await, StatusCode::OK);

    let ok = app
        .send(
            Req::put("/api/v1/me/password")
                .session(&current)
                .json(password_change(ANA_PASSWORD, "nueva-contraseña")),
        )
        .await;
    assert_eq!(ok.status, StatusCode::NO_CONTENT, "{}", ok.text());

    assert_eq!(app.me_status(&current).await, StatusCode::OK);
    assert_eq!(app.me_status(&other).await, StatusCode::UNAUTHORIZED);
    let principal = tokens::authenticate(&app.state, &secret)
        .await
        .expect("el token MCP sigue funcionando");
    assert_eq!(principal.username, "ana");

    assert_eq!(
        app.login("ana", ANA_PASSWORD).await.status,
        StatusCode::UNAUTHORIZED
    );
    app.login_ok("ana", "nueva-contraseña").await;
}

#[tokio::test]
async fn admin_reset_closes_all_sessions_and_keeps_tokens() {
    let app = TestApp::new().await;
    let (admin, ana_id) = admin_and_ana(&app).await;
    let first = app.login_ok("ana", ANA_PASSWORD).await;
    let second = app.login_ok("ana", ANA_PASSWORD).await;
    let secret = create_token(&app, &first).await;

    let short = app
        .send(
            Req::put(&format!("/api/v1/admin/users/{ana_id}/password"))
                .session(&admin)
                .json(json!({ "password": "corta" })),
        )
        .await;
    app.assert_error(&short, StatusCode::BAD_REQUEST, "INVALID_INPUT");

    let resp = app
        .send(
            Req::put(&format!("/api/v1/admin/users/{ana_id}/password"))
                .session(&admin)
                .json(json!({ "password": "restablecida-1" })),
        )
        .await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT, "{}", resp.text());

    assert_eq!(app.me_status(&first).await, StatusCode::UNAUTHORIZED);
    assert_eq!(app.me_status(&second).await, StatusCode::UNAUTHORIZED);
    assert_eq!(app.me_status(&admin).await, StatusCode::OK);
    tokens::authenticate(&app.state, &secret)
        .await
        .expect("el token MCP sigue funcionando");
    assert_eq!(
        app.login("ana", ANA_PASSWORD).await.status,
        StatusCode::UNAUTHORIZED
    );
    app.login_ok("ana", "restablecida-1").await;

    let missing = app
        .send(
            Req::put("/api/v1/admin/users/inexistente/password")
                .session(&admin)
                .json(json!({ "password": "restablecida-1" })),
        )
        .await;
    app.assert_error(&missing, StatusCode::NOT_FOUND, "NOT_FOUND");
}

// --- Formato común ----------------------------------------------------------------

#[tokio::test]
async fn api_responses_are_not_cached() {
    let app = TestApp::new().await;
    let status = app.send(Req::get("/api/v1/setup/status")).await;
    assert_eq!(status.header("cache-control"), Some("no-store"));
    let admin = app.setup_admin().await;
    let me = app.send(Req::get("/api/v1/me").session(&admin)).await;
    assert_eq!(me.header("cache-control"), Some("no-store"));
    let error = app.send(Req::get("/api/v1/me")).await;
    assert_eq!(error.header("cache-control"), Some("no-store"));
    let unknown = app
        .send(Req::get("/api/v1/no-existe").session(&admin))
        .await;
    app.assert_error(&unknown, StatusCode::NOT_FOUND, "NOT_FOUND");
    assert_eq!(unknown.header("cache-control"), Some("no-store"));
}

#[tokio::test]
async fn malformed_json_is_invalid_input() {
    let app = TestApp::new().await;
    let resp = app
        .send(
            Req::post("/api/v1/setup")
                .pre_session_csrf()
                .json(json!({ "username": ADMIN })),
        )
        .await;
    assert_eq!(resp.status, StatusCode::BAD_REQUEST);
    assert_eq!(resp.error_code(), "INVALID_INPUT");
}

// --- Hallazgos de la auditoría de la fase 1 ---------------------------------------

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn concurrent_logins_cannot_exceed_the_lockout() {
    let app = std::sync::Arc::new(TestApp::new().await);
    app.setup_admin().await;
    let login = || Req::post("/api/v1/auth/login");
    fail_login_times(&app, login, 4).await;
    // Con 4 fallos solo queda un intento. Si diez llegan a la vez, solo uno puede
    // verificar la contraseña; antes de contar al empezar, los diez la verificaban.
    let mut attempts = tokio::task::JoinSet::new();
    for _ in 0..10 {
        let app = app.clone();
        attempts.spawn(async move { app.login(ADMIN, ADMIN_PASSWORD).await.status });
    }
    let mut statuses = attempts.join_all().await;
    statuses.sort();
    let mut expected = vec![StatusCode::TOO_MANY_REQUESTS; 9];
    expected.insert(0, StatusCode::OK);
    assert_eq!(statuses, expected);
}

#[tokio::test]
async fn wrong_current_password_counts_towards_the_lockout() {
    let app = TestApp::new().await;
    admin_and_ana(&app).await;
    let session = app.login_ok("ana", ANA_PASSWORD).await;
    let change = || {
        Req::put("/api/v1/me/password")
            .session(&session)
            .json(password_change("contraseña-mala", "nueva-contraseña"))
    };
    for _ in 0..4 {
        assert_eq!(app.send(change()).await.status, StatusCode::BAD_REQUEST);
    }
    let fifth = app.send(change()).await;
    app.assert_error(&fifth, StatusCode::TOO_MANY_REQUESTS, "LOGIN_LOCKED");
    // El bloqueo es el mismo que el del login de esa usuaria desde esa IP.
    let login = app.login("ana", ANA_PASSWORD).await;
    assert_eq!(login.status, StatusCode::TOO_MANY_REQUESTS);
}

#[tokio::test]
async fn overlong_usernames_do_not_grow_the_lockout() {
    let app = TestApp::new().await;
    app.setup_admin().await;
    let huge = "x".repeat(100_000);
    for _ in 0..3 {
        let resp = app.login(&huge, "contraseña-mala").await;
        app.assert_error(&resp, StatusCode::UNAUTHORIZED, "UNAUTHENTICATED");
    }
    assert!(app.state.lockout.is_empty());
}

#[tokio::test]
async fn pre_session_origin_uses_forwarded_host_from_trusted_proxy() {
    const PROXY: &str = "10.0.0.1";
    let app = TestApp::with_env(&[("TRUSTED_PROXIES", PROXY)]).await;
    app.setup_admin().await;
    // El proxy reescribe `Host`; el navegador envía el origen público.
    let behind_proxy = |forwarded_host: &str, peer: &str| {
        Req::post("/api/v1/auth/login")
            .peer_ip(peer)
            .header("host", "127.0.0.1:8080")
            .header("origin", "https://archivos.casa")
            .header("x-forwarded-host", forwarded_host)
    };
    let ok = app
        .login_from(ADMIN, ADMIN_PASSWORD, behind_proxy("archivos.casa", PROXY))
        .await;
    assert_eq!(ok.status, StatusCode::OK, "{}", ok.text());
    let other_site = app
        .login_from(ADMIN, ADMIN_PASSWORD, behind_proxy("otra.casa", PROXY))
        .await;
    assert_eq!(other_site.status, StatusCode::FORBIDDEN);
    // Un cliente que no es el proxy no puede fijar el host con la cabecera.
    let spoofed = app
        .login_from(
            ADMIN,
            ADMIN_PASSWORD,
            behind_proxy("archivos.casa", "203.0.113.5"),
        )
        .await;
    assert_eq!(spoofed.status, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn login_replaces_the_previous_session_of_the_browser() {
    let app = TestApp::new().await;
    let first = app.setup_admin().await;
    let second = app
        .login_from(
            ADMIN,
            ADMIN_PASSWORD,
            Req::post("/api/v1/auth/login").cookie(&first.token),
        )
        .await
        .session();
    assert_eq!(app.me_status(&first).await, StatusCode::UNAUTHORIZED);
    assert_eq!(app.me_status(&second).await, StatusCode::OK);
}

/// Una lectura no espera a quien esté escribiendo en la base de datos: la sesión solo
/// se escribe cuando toca renovarla (ADR 0023 §12).
#[tokio::test]
async fn reads_do_not_wait_for_a_writer() {
    use sqlx::Connection;

    let app = TestApp::new().await;
    let session = app.setup_admin().await;
    let path = app.data_dir().join(discodrilo::db::DATABASE_FILE);
    let options = sqlx::sqlite::SqliteConnectOptions::new().filename(path);
    let mut writer = sqlx::SqliteConnection::connect_with(&options)
        .await
        .expect("conexión");
    sqlx::query("BEGIN IMMEDIATE")
        .execute(&mut writer)
        .await
        .expect("turno de escritura");

    // Con una escritura en marcha, un UPDATE agotaría los 5 s y daría un error.
    let started = std::time::Instant::now();
    assert_eq!(app.me_status(&session).await, StatusCode::OK);
    assert!(started.elapsed() < std::time::Duration::from_secs(4));

    sqlx::query("ROLLBACK")
        .execute(&mut writer)
        .await
        .expect("fin");
}
