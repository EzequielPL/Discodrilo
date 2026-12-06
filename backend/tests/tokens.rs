//! Fase 1: tokens MCP personales en «Mi cuenta» (RF-11, ADR 0023).

mod common;

use axum::http::StatusCode;
use common::{Req, Session, TestApp};
use discodrilo::auth::tokens;
use discodrilo::error::ErrorCode;
use serde_json::{json, Value};
use time::Duration;

const PASSWORD: &str = "contraseña-segura";

async fn create(app: &TestApp, session: &Session, name: &str) -> Value {
    let resp = app
        .send(
            Req::post("/api/v1/me/tokens")
                .session(session)
                .json(json!({ "name": name })),
        )
        .await;
    assert_eq!(resp.status, StatusCode::CREATED, "{}", resp.text());
    assert_eq!(resp.header("cache-control"), Some("no-store"));
    resp.json()
}

async fn list(app: &TestApp, session: &Session) -> Value {
    let resp = app
        .send(Req::get("/api/v1/me/tokens").session(session))
        .await;
    assert_eq!(resp.status, StatusCode::OK);
    resp.json()
}

#[tokio::test]
async fn token_is_shown_once_and_never_listed() {
    let app = TestApp::new().await;
    let admin = app.setup_admin().await;
    let created = create(&app, &admin, "  portátil  ").await;
    let secret = created["token"].as_str().expect("token");
    assert!(secret.starts_with("dsc_"), "{secret}");
    assert_eq!(secret.len(), 47);
    assert_eq!(created["name"], "portátil");
    assert!(created["id"].is_string());
    assert_eq!(created["created_at"], "2026-12-06T12:00:00.000Z");
    assert_eq!(created["last_used_at"], Value::Null);

    let listed = list(&app, &admin).await;
    let tokens = listed["tokens"].as_array().expect("tokens");
    assert_eq!(tokens.len(), 1);
    assert_eq!(tokens[0]["id"], created["id"]);
    assert_eq!(tokens[0]["name"], "portátil");
    assert!(tokens[0].get("token").is_none());
    let text = listed.to_string();
    assert!(!text.contains(secret) && !text.contains("dsc_"));
}

#[tokio::test]
async fn token_name_is_validated() {
    let app = TestApp::new().await;
    let admin = app.setup_admin().await;
    for name in ["", "   ", &"ñ".repeat(65), "a\nb"] {
        let resp = app
            .send(
                Req::post("/api/v1/me/tokens")
                    .session(&admin)
                    .json(json!({ "name": name })),
            )
            .await;
        app.assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
    }
    assert_eq!(list(&app, &admin).await["tokens"], json!([]));
}

#[tokio::test]
async fn authenticate_acts_as_owner_and_records_last_use() {
    let app = TestApp::new().await;
    let admin = app.setup_admin().await;
    app.create_user(&admin, "ana", PASSWORD, "user", json!([]))
        .await;
    let ana = app.login_ok("ana", PASSWORD).await;
    let secret = create(&app, &ana, "agente").await["token"]
        .as_str()
        .expect("token")
        .to_owned();

    app.advance(Duration::minutes(5));
    let principal = tokens::authenticate(&app.state, &secret)
        .await
        .expect("token válido");
    assert_eq!(principal.user_id, ana.user_id);
    assert_eq!(principal.username, "ana");
    assert_eq!(principal.role, discodrilo::permissions::Role::User);

    let listed = list(&app, &ana).await;
    assert_eq!(
        listed["tokens"][0]["last_used_at"],
        "2026-12-06T12:05:00.000Z"
    );

    // Como mucho una actualización por minuto.
    app.advance(Duration::seconds(30));
    tokens::authenticate(&app.state, &secret)
        .await
        .expect("token válido");
    assert_eq!(
        list(&app, &ana).await["tokens"][0]["last_used_at"],
        "2026-12-06T12:05:00.000Z"
    );
    app.advance(Duration::seconds(31));
    tokens::authenticate(&app.state, &secret)
        .await
        .expect("token válido");
    assert_eq!(
        list(&app, &ana).await["tokens"][0]["last_used_at"],
        "2026-12-06T12:06:01.000Z"
    );

    // Los tokens de un usuario no aparecen en la lista de otro.
    assert_eq!(list(&app, &admin).await["tokens"], json!([]));
}

#[tokio::test]
async fn unknown_or_malformed_tokens_are_rejected() {
    let app = TestApp::new().await;
    app.setup_admin().await;
    for secret in ["", "dsc_", "dsc_inventado", "sin-prefijo"] {
        let error = tokens::authenticate(&app.state, secret)
            .await
            .expect_err("rechazado");
        assert_eq!(error.code, ErrorCode::Unauthenticated, "{secret:?}");
    }
}

#[tokio::test]
async fn revoke_own_token_only() {
    let app = TestApp::new().await;
    let admin = app.setup_admin().await;
    app.create_user(&admin, "ana", PASSWORD, "user", json!([]))
        .await;
    let ana = app.login_ok("ana", PASSWORD).await;
    let first = create(&app, &ana, "uno").await;
    let second = create(&app, &ana, "dos").await;
    let first_id = first["id"].as_str().expect("id");
    let first_secret = first["token"].as_str().expect("token");
    let second_secret = second["token"].as_str().expect("token");

    // Otro usuario (aunque sea admin) no puede revocarlo: responde como inexistente.
    let resp = app
        .send(Req::delete(&format!("/api/v1/me/tokens/{first_id}")).session(&admin))
        .await;
    app.assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
    tokens::authenticate(&app.state, first_secret)
        .await
        .expect("sigue activo");

    // Sin CSRF no se revoca.
    let resp = app
        .send(Req::delete(&format!("/api/v1/me/tokens/{first_id}")).cookie(&ana.token))
        .await;
    assert_eq!(resp.status, StatusCode::FORBIDDEN);

    let resp = app
        .send(Req::delete(&format!("/api/v1/me/tokens/{first_id}")).session(&ana))
        .await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT);

    let error = tokens::authenticate(&app.state, first_secret)
        .await
        .expect_err("revocado");
    assert_eq!(error.code, ErrorCode::Unauthenticated);
    tokens::authenticate(&app.state, second_secret)
        .await
        .expect("el otro token sigue activo");

    let listed = list(&app, &ana).await;
    let ids: Vec<_> = listed["tokens"]
        .as_array()
        .expect("tokens")
        .iter()
        .map(|t| t["id"].clone())
        .collect();
    assert_eq!(ids, [second["id"].clone()]);

    // Revocar dos veces o un id desconocido: 404.
    let resp = app
        .send(Req::delete(&format!("/api/v1/me/tokens/{first_id}")).session(&ana))
        .await;
    assert_eq!(resp.status, StatusCode::NOT_FOUND);
    let resp = app
        .send(Req::delete("/api/v1/me/tokens/desconocido").session(&ana))
        .await;
    assert_eq!(resp.status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn tokens_require_a_session() {
    let app = TestApp::new().await;
    app.setup_admin().await;
    let resp = app.send(Req::get("/api/v1/me/tokens")).await;
    app.assert_error(&resp, StatusCode::UNAUTHORIZED, "UNAUTHENTICATED");
    let resp = app
        .send(
            Req::post("/api/v1/me/tokens")
                .csrf("x")
                .json(json!({ "name": "x" })),
        )
        .await;
    assert_eq!(resp.status, StatusCode::UNAUTHORIZED);
}
