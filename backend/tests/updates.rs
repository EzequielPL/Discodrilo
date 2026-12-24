//! Aviso de versiones nuevas y actualización desde la web (RF-12, ADR 0031). GitHub es
//! aquí un servidor local: las pruebas nunca salen a la red.

mod common;

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use axum::extract::State;
use axum::http::header::{AUTHORIZATION, COOKIE, USER_AGENT};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use discodrilo::maintenance;
use serde_json::{json, Value};

use common::{Req, Resp, Session, TestApp, USER_PASSWORD};

const UPDATES: &str = "/api/v1/admin/updates";
const CHECK: &str = "/api/v1/admin/updates/check";
const INSTALL: &str = "/api/v1/admin/updates/install";

/// GitHub de mentira: responde lo que se le diga y cuenta las consultas.
#[derive(Clone)]
struct FakeGitHub {
    answer: Arc<Mutex<(StatusCode, String)>>,
    requests: Arc<AtomicUsize>,
    url: String,
}

impl FakeGitHub {
    async fn start() -> Self {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("puerto libre");
        let address = listener.local_addr().expect("dirección");
        let github = Self {
            answer: Arc::new(Mutex::new((StatusCode::NOT_FOUND, String::new()))),
            requests: Arc::default(),
            url: format!("http://{address}/releases/latest"),
        };
        let router = Router::new()
            .route("/releases/latest", get(Self::respond))
            .with_state(github.clone());
        tokio::spawn(async move { axum::serve(listener, router).await });
        github
    }

    async fn respond(State(github): State<Self>, headers: HeaderMap) -> Response {
        github.requests.fetch_add(1, Ordering::SeqCst);
        // No se envía nada de la instalación, solo la versión.
        assert!(!headers.contains_key(AUTHORIZATION) && !headers.contains_key(COOKIE));
        assert_eq!(
            headers[USER_AGENT],
            concat!("discodrilo/", env!("CARGO_PKG_VERSION"))
        );
        let (status, body) = github.answer.lock().expect("respuesta").clone();
        (status, body).into_response()
    }

    fn answer(&self, status: StatusCode, body: impl ToString) {
        *self.answer.lock().expect("respuesta") = (status, body.to_string());
    }

    fn release(&self, tag: &str) {
        self.answer(
            StatusCode::OK,
            json!({ "tag_name": tag, "published_at": "2026-12-05T10:30:00Z", "body": "notas" }),
        );
    }

    fn count(&self) -> usize {
        self.requests.load(Ordering::SeqCst)
    }
}

async fn setup() -> (TestApp, Session, FakeGitHub) {
    let github = FakeGitHub::start().await;
    let app = TestApp::with_env(&[("DISCODRILO_RELEASES_URL", &github.url)]).await;
    let admin = app.setup_admin().await;
    (app, admin, github)
}

async fn status(app: &TestApp, admin: &Session) -> Value {
    let resp = app.send(Req::get(UPDATES).session(admin)).await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    resp.json()
}

async fn check(app: &TestApp, admin: &Session) -> Resp {
    app.send(Req::post(CHECK).session(admin)).await
}

async fn install(app: &TestApp, admin: &Session) -> Resp {
    app.send(Req::post(INSTALL).session(admin)).await
}

fn signal(app: &TestApp, name: &str, text: &str) {
    let dir = app.data_dir().join("update");
    std::fs::create_dir_all(&dir).expect("carpeta de señales");
    std::fs::write(dir.join(name), text).expect("señal");
}

#[tokio::test]
async fn before_any_check_only_the_running_version_is_known() {
    let (app, admin, github) = setup().await;
    assert_eq!(
        status(&app, &admin).await,
        json!({
            "current_version": env!("CARGO_PKG_VERSION"),
            "enabled": true,
            "checked_at": null,
            "latest": null,
            "update_available": false,
            "installer": { "state": "none", "last_result": null },
        })
    );
    assert_eq!(github.count(), 0, "consultar el estado no sale a la red");
}

#[tokio::test]
async fn a_newer_release_is_announced() {
    let (app, admin, github) = setup().await;
    github.release("v99.0.0");
    let resp = check(&app, &admin).await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    let body = resp.json();
    assert_eq!(body["update_available"], true);
    assert_eq!(body["checked_at"], "2026-12-06T12:00:00.000Z");
    assert_eq!(
        body["latest"],
        json!({
            "version": "99.0.0",
            "published_at": "2026-12-05T10:30:00.000Z",
            "url": "https://github.com/EzequielPL/Discodrilo/releases/tag/v99.0.0",
        })
    );
    // La respuesta se conserva tras reiniciar, sin volver a preguntar.
    let app = app.restart().await;
    assert_eq!(status(&app, &admin).await["latest"]["version"], "99.0.0");
    assert_eq!(github.count(), 1);
}

#[tokio::test]
async fn the_same_or_an_older_release_is_not_an_update() {
    let (app, admin, github) = setup().await;
    for tag in [concat!("v", env!("CARGO_PKG_VERSION")), "v0.1.0"] {
        github.release(tag);
        let body = check(&app, &admin).await.json();
        assert_eq!(body["latest"]["version"], tag[1..], "{tag}");
        assert_eq!(body["update_available"], false, "{tag}");
        app.advance(time::Duration::minutes(2));
    }
}

#[tokio::test]
async fn without_a_usable_release_there_is_nothing_to_announce() {
    let (app, admin, github) = setup().await;
    // 404: el repositorio no tiene ninguna publicada.
    let body = check(&app, &admin).await.json();
    assert_eq!(body["latest"], Value::Null);
    assert_eq!(body["checked_at"], "2026-12-06T12:00:00.000Z");
    app.advance(time::Duration::minutes(2));
    github.release("v99.0.0-rc1");
    let body = check(&app, &admin).await.json();
    assert_eq!(body["latest"], Value::Null);
    assert_eq!(github.count(), 2);
}

#[tokio::test]
async fn a_failed_check_keeps_the_previous_answer() {
    let (app, admin, github) = setup().await;
    github.release("v99.0.0");
    check(&app, &admin).await;
    app.advance(time::Duration::hours(1));
    for (code, body) in [
        (StatusCode::FORBIDDEN, "{}".to_owned()),
        (StatusCode::OK, "no es json".to_owned()),
        (
            StatusCode::OK,
            json!({ "tag_name": "v99.0.1", "published_at": "ayer" }).to_string(),
        ),
    ] {
        github.answer(code, body);
        let resp = check(&app, &admin).await;
        app.assert_error(
            &resp,
            StatusCode::SERVICE_UNAVAILABLE,
            "UPDATE_CHECK_FAILED",
        );
        let body = status(&app, &admin).await;
        assert_eq!(body["latest"]["version"], "99.0.0");
        assert_eq!(body["checked_at"], "2026-12-06T12:00:00.000Z");
    }
}

#[tokio::test]
async fn without_network_the_check_fails_with_a_clear_error() {
    let app = TestApp::new().await;
    let admin = app.setup_admin().await;
    let resp = check(&app, &admin).await;
    app.assert_error(
        &resp,
        StatusCode::SERVICE_UNAVAILABLE,
        "UPDATE_CHECK_FAILED",
    );
    // Y el mantenimiento sigue como si nada.
    maintenance::run_once(&app.state).await;
}

#[tokio::test]
async fn maintenance_checks_once_a_day() {
    let (app, admin, github) = setup().await;
    github.release("v99.0.0");
    maintenance::run_once(&app.state).await;
    maintenance::run_once(&app.state).await;
    assert_eq!(github.count(), 1);
    assert_eq!(status(&app, &admin).await["update_available"], true);
    app.advance(time::Duration::hours(23));
    maintenance::run_once(&app.state).await;
    assert_eq!(github.count(), 1);
    app.advance(time::Duration::hours(1));
    // Un fallo no cuenta: se repite en la pasada siguiente.
    github.answer(StatusCode::BAD_GATEWAY, "");
    maintenance::run_once(&app.state).await;
    github.release("v99.0.1");
    maintenance::run_once(&app.state).await;
    maintenance::run_once(&app.state).await;
    assert_eq!(github.count(), 3);
}

#[tokio::test]
async fn switched_off_nothing_is_asked_automatically() {
    let (app, admin, github) = setup().await;
    github.release("v99.0.0");
    let resp = app
        .send(
            Req::patch(UPDATES)
                .session(&admin)
                .json(json!({ "enabled": false })),
        )
        .await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    assert_eq!(resp.json()["enabled"], false);
    let app = app.restart().await;
    maintenance::run_once(&app.state).await;
    assert_eq!(github.count(), 0);
    assert_eq!(status(&app, &admin).await["enabled"], false);
    // «Buscar ahora» sigue funcionando.
    assert_eq!(check(&app, &admin).await.json()["update_available"], true);
}

#[tokio::test]
async fn repeated_manual_checks_do_not_ask_again() {
    let (app, admin, github) = setup().await;
    let (a, b) = tokio::join!(check(&app, &admin), check(&app, &admin));
    assert_eq!((a.status, b.status), (StatusCode::OK, StatusCode::OK));
    assert_eq!(github.count(), 1);
    app.advance(time::Duration::seconds(61));
    check(&app, &admin).await;
    assert_eq!(github.count(), 2);
}

#[tokio::test]
async fn only_the_admin_sees_or_changes_anything() {
    let (app, admin, github) = setup().await;
    github.release("v99.0.0");
    check(&app, &admin).await;
    signal(&app, "agent", "ready\n");
    app.create_user(&admin, "vera", USER_PASSWORD, "user", json!([]))
        .await;
    let vera = app.login_ok("vera", USER_PASSWORD).await;
    let requests = |session: Option<&Session>| {
        [
            Req::get(UPDATES),
            Req::patch(UPDATES).json(json!({ "enabled": false })),
            Req::post(CHECK),
            Req::post(INSTALL),
        ]
        .map(|req| match session {
            Some(session) => req.session(session),
            None => req,
        })
    };
    for req in requests(Some(&vera)) {
        let resp = app.send(req).await;
        app.assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");
    }
    for req in requests(None) {
        let resp = app.send(req).await;
        app.assert_error(&resp, StatusCode::UNAUTHORIZED, "UNAUTHENTICATED");
    }
    // Sin token CSRF tampoco.
    let resp = app.send(Req::post(INSTALL).cookie(&admin.token)).await;
    app.assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");
    assert_eq!(github.count(), 1);
    assert!(!app.data_dir().join("update/request").exists());
    assert_eq!(status(&app, &admin).await["enabled"], true);
}

#[tokio::test]
async fn installing_leaves_a_signal_for_the_script() {
    let (app, admin, github) = setup().await;
    github.release("v99.0.0");
    check(&app, &admin).await;
    signal(&app, "agent", "ready\n");
    signal(&app, "result", "failed\n");
    assert_eq!(
        status(&app, &admin).await["installer"],
        json!({ "state": "ready", "last_result": "failed" })
    );
    let resp = install(&app, &admin).await;
    assert_eq!(resp.status, StatusCode::ACCEPTED, "{}", resp.text());
    assert_eq!(
        resp.json()["installer"],
        json!({ "state": "installing", "last_result": null })
    );
    let request = std::fs::read(app.data_dir().join("update/request")).expect("petición");
    assert_eq!(request, b"install\n");
    // Una segunda pulsación no la repite.
    let resp = install(&app, &admin).await;
    app.assert_error(&resp, StatusCode::CONFLICT, "CONFLICT");
}

#[tokio::test]
async fn it_cannot_install_without_a_new_version_or_a_ready_script() {
    let (app, admin, github) = setup().await;
    signal(&app, "agent", "ready\n");
    let resp = install(&app, &admin).await;
    app.assert_error(&resp, StatusCode::CONFLICT, "CONFLICT");
    github.release("v99.0.0");
    check(&app, &admin).await;
    for (agent, state) in [("pinned\n", "pinned"), ("", "none")] {
        signal(&app, "agent", agent);
        assert_eq!(status(&app, &admin).await["installer"]["state"], state);
        let resp = install(&app, &admin).await;
        app.assert_error(&resp, StatusCode::CONFLICT, "CONFLICT");
    }
    assert!(!app.data_dir().join("update/request").exists());
}

/// Las restricciones de la tabla: una sola fila, y versión y fecha van juntas.
#[tokio::test]
async fn the_table_only_admits_one_consistent_row() {
    let app = TestApp::new().await;
    let options =
        sqlx::sqlite::SqliteConnectOptions::new().filename(app.data_dir().join("discodrilo.db"));
    let pool = sqlx::SqlitePool::connect_with(options).await.expect("abre");
    for sql in [
        "INSERT INTO update_check (id) VALUES (2)",
        "INSERT INTO update_check (id) VALUES (1)",
        "UPDATE update_check SET enabled = 2",
        "UPDATE update_check SET checked_at = 'x', latest_version = '1.0.0'",
        "UPDATE update_check SET latest_version = '1.0.0', published_at = 'x'",
    ] {
        assert!(sqlx::query(sql).execute(&pool).await.is_err(), "{sql}");
    }
}
