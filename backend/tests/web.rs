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
    // Además de /api y /mcp, el descubrimiento y registro OAuth que prueban los
    // clientes MCP (ADR 0028 §10): nunca la SPA con 200.
    for path in [
        "/api/x",
        "/api",
        "/api/v2/me",
        "/mcp/otra",
        "/.well-known/oauth-protected-resource",
        "/.well-known/oauth-protected-resource/mcp",
        "/.well-known/oauth-authorization-server",
        "/.well-known/openid-configuration",
        "/register",
        "/authorize",
        "/token",
    ] {
        for method in ["GET", "POST"] {
            let resp = app
                .send(Req::new(method.parse().expect("método"), path))
                .await;
            app.assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
            assert!(
                resp.header("content-type")
                    .is_some_and(|v| v.starts_with("application/json")),
                "{method} {path}"
            );
        }
    }
    // Las rutas de la SPA siguen sirviendo index.html.
    for path in [
        "/",
        "/login",
        "/s/abc/carpeta",
        "/papelera",
        "/cuenta",
        "/admin/usuarios",
        "/tokens",
        "/registro",
    ] {
        let resp = app.send(Req::get(path)).await;
        assert_eq!(resp.status, StatusCode::OK, "{path}");
        assert!(
            resp.header("content-type")
                .is_some_and(|v| v.starts_with("text/html")),
            "{path}"
        );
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
async fn explorer_folders_with_dots_are_the_spa() {
    let app = TestApp::new().await;
    let paths = ["/s/abc/v1.0", "/s/abc/Dr.%20House", "/s/abc/v1.0/sub.d"];
    // Antes del setup redirigen a la bienvenida, como cualquier página (ADR 0010).
    for path in paths {
        let resp = app.send(Req::get(path)).await;
        assert_eq!(resp.status, StatusCode::SEE_OTHER, "{path}");
        assert_eq!(resp.header("location"), Some("/bienvenida"), "{path}");
    }
    app.setup_admin().await;
    for path in paths {
        let resp = app.send(Req::get(path)).await;
        assert_eq!(resp.status, StatusCode::OK, "{path}");
        assert!(
            resp.header("content-type")
                .is_some_and(|v| v.starts_with("text/html")),
            "{path}"
        );
    }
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

#[test]
fn asset_content_types() {
    // Tipografías Geist (ADR 0027 §9), worker de pdf.js y el resto de la SPA.
    for (path, expected) in [
        ("assets/geist-latin-wght-normal-abc.woff2", "font/woff2"),
        // Ambos tipos de JavaScript son válidos para módulos (RFC 9239).
        ("assets/pdf.worker.min-abc.mjs", "application/javascript"),
        ("assets/index-abc.js", "text/javascript"),
        ("assets/index-abc.css", "text/css"),
        ("logo.svg", "image/svg+xml"),
        ("favicon.svg", "image/svg+xml"),
        ("index.html", "text/html"),
        ("sin-extension", "application/octet-stream"),
    ] {
        assert_eq!(discodrilo::web::content_type(path), expected, "{path}");
    }
}

#[tokio::test]
async fn spa_responses_carry_csp_but_api_does_not() {
    let app = TestApp::new().await;
    app.setup_admin().await;
    let expected = discodrilo::web::CONTENT_SECURITY_POLICY_VALUE;
    assert!(expected.contains("script-src 'self';"), "{expected}");
    assert!(expected.contains("frame-ancestors 'none'"), "{expected}");
    // Ruta de la SPA (fallback a index.html) y recurso servido por su nombre.
    for path in ["/", "/cuenta", "/index.html"] {
        let resp = app.send(Req::get(path)).await;
        assert_eq!(resp.status, StatusCode::OK, "{path}");
        assert_eq!(
            resp.header("content-security-policy"),
            Some(expected),
            "{path}"
        );
        assert_eq!(resp.header("x-frame-options"), Some("DENY"), "{path}");
    }
    let resp = app.send(Req::get("/api/v1/setup/status")).await;
    assert_eq!(resp.status, StatusCode::OK);
    assert_eq!(resp.header("content-security-policy"), None);
}
