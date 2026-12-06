//! Fase 1: SPA embebida, redirección a la bienvenida mientras falte el primer admin
//! (ADR 0010) y rutas reservadas.

mod common;

use axum::http::StatusCode;
use common::{Req, TestApp};

#[tokio::test]
async fn pages_redirect_to_welcome_until_setup() {
    let app = TestApp::new().await;
    for path in ["/", "/admin/usuarios", "/cuenta"] {
        let resp = app.send(Req::get(path)).await;
        assert_eq!(resp.status, StatusCode::SEE_OTHER, "{path}");
        assert_eq!(resp.header("location"), Some("/bienvenida"), "{path}");
    }

    let resp = app.send(Req::get("/bienvenida")).await;
    assert_eq!(resp.status, StatusCode::OK);
    assert!(resp
        .header("content-type")
        .is_some_and(|v| v.starts_with("text/html")));
    assert_eq!(resp.header("cache-control"), Some("no-cache"));
    assert_eq!(resp.header("x-content-type-options"), Some("nosniff"));

    app.setup_admin().await;

    let resp = app.send(Req::get("/bienvenida")).await;
    assert_eq!(resp.status, StatusCode::SEE_OTHER);
    assert_eq!(resp.header("location"), Some("/"));

    for path in ["/", "/admin/usuarios", "/cuenta"] {
        let resp = app.send(Req::get(path)).await;
        assert_eq!(resp.status, StatusCode::OK, "{path}");
        assert!(resp
            .header("content-type")
            .is_some_and(|v| v.starts_with("text/html")));
    }
}

#[tokio::test]
async fn reserved_prefixes_are_json_not_found() {
    let app = TestApp::new().await;
    app.setup_admin().await;
    for path in ["/api/x", "/api", "/api/v2/me", "/mcp/otra"] {
        let resp = app.send(Req::get(path)).await;
        app.assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
        assert!(resp
            .header("content-type")
            .is_some_and(|v| v.starts_with("application/json")));
    }
}

#[tokio::test]
async fn missing_assets_are_not_the_spa() {
    let app = TestApp::new().await;
    app.setup_admin().await;
    for path in ["/assets/does-not-exist.js", "/favicon-inexistente.ico"] {
        let resp = app.send(Req::get(path)).await;
        assert_eq!(resp.status, StatusCode::NOT_FOUND, "{path}");
    }
    // Tampoco antes del setup: los recursos no redirigen.
    let fresh = TestApp::new().await;
    let resp = fresh.send(Req::get("/assets/does-not-exist.js")).await;
    assert_eq!(resp.status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn path_traversal_is_rejected() {
    let app = TestApp::new().await;
    app.setup_admin().await;
    for path in ["/assets/../index.html", "/..%5Cindex.html"] {
        let resp = app.send(Req::get(path)).await;
        assert_eq!(resp.status, StatusCode::NOT_FOUND, "{path}");
    }
}

#[tokio::test]
async fn pages_only_accept_get_and_head() {
    let app = TestApp::new().await;
    app.setup_admin().await;
    let resp = app.send(Req::post("/cuenta")).await;
    assert_eq!(resp.status, StatusCode::METHOD_NOT_ALLOWED);
    let resp = app.send(Req::new(axum::http::Method::HEAD, "/")).await;
    assert_eq!(resp.status, StatusCode::OK);
}
