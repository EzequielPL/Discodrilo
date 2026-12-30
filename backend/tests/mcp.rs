//! Fase 6: servidor MCP en `/mcp` (RF-11, ADR 0003, 0009, 0014, 0022 y 0028) con el
//! cliente real de `rmcp` contra el router servido en un puerto local: herramientas,
//! tokens, Origin, permisos actuales en cada llamada, montajes `ro`, límites,
//! `write_file`, papelera, paridad con REST y defensas de la extracción PDF.

mod common;

use std::io::Write;
use std::net::SocketAddr;
use std::time::{Duration, Instant};

use axum::http::StatusCode;
use base64::Engine;
use common::{encode, share_url, EditFixture, Req, Session, TestApp};
use discodrilo::AppState;
use rmcp::model::{CallToolRequestParams, CallToolResult};
use rmcp::service::RunningService;
use rmcp::transport::streamable_http_client::StreamableHttpClientTransportConfig;
use rmcp::transport::StreamableHttpClientTransport;
use rmcp::{RoleClient, ServiceExt};
use serde_json::{json, Value};

const MIB: usize = 1_048_576;

type Client = RunningService<RoleClient, ()>;

/// Sirve la aplicación en un puerto local y devuelve la URL de `/mcp`.
async fn serve(state: AppState) -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("puerto local");
    let addr = listener.local_addr().expect("dirección");
    let app = discodrilo::app(state).into_make_service_with_connect_info::<SocketAddr>();
    tokio::spawn(async move {
        axum::serve(listener, app)
            .await
            .expect("servidor de prueba");
    });
    format!("http://{addr}/mcp")
}

async fn try_connect(url: &str, token: &str) -> Result<Client, String> {
    let transport = StreamableHttpClientTransport::from_config(
        StreamableHttpClientTransportConfig::with_uri(url.to_owned())
            .auth_header(token.to_owned())
            .max_json_response_size(32 * MIB),
    );
    ().serve(transport).await.map_err(|e| e.to_string())
}

async fn connect(url: &str, token: &str) -> Client {
    try_connect(url, token)
        .await
        .unwrap_or_else(|e| panic!("el cliente MCP no se conecta: {e}"))
}

async fn try_call(client: &Client, tool: &str, args: Value) -> Result<CallToolResult, String> {
    let Value::Object(args) = args else {
        panic!("argumentos como objeto");
    };
    client
        .call_tool(CallToolRequestParams::new(tool.to_owned()).with_arguments(args))
        .await
        .map_err(|e| e.to_string())
}

async fn call(client: &Client, tool: &str, args: Value) -> CallToolResult {
    try_call(client, tool, args)
        .await
        .unwrap_or_else(|e| panic!("{tool}: {e}"))
}

fn first_text(result: &CallToolResult) -> String {
    result
        .content
        .first()
        .and_then(|c| c.as_text())
        .map(|t| t.text.clone())
        .unwrap_or_default()
}

/// Resultado correcto: `structuredContent` igual al JSON del texto.
fn ok(result: &CallToolResult) -> Value {
    assert_ne!(result.is_error, Some(true), "error: {}", first_text(result));
    let structured = result
        .structured_content
        .clone()
        .expect("structuredContent");
    let text: Value = serde_json::from_str(&first_text(result)).expect("texto JSON");
    assert_eq!(text, structured, "texto y structuredContent coinciden");
    structured
}

/// Código de un error de herramienta (`isError` y `{"code","message"}`).
fn err(result: &CallToolResult) -> String {
    assert_eq!(result.is_error, Some(true), "se esperaba error: {result:?}");
    let body: Value = serde_json::from_str(&first_text(result)).expect("error JSON");
    let object = body.as_object().expect("objeto");
    assert_eq!(object.len(), 2, "solo code y message: {body}");
    let message = body["message"].as_str().expect("mensaje");
    assert!(!message.is_empty());
    assert!(!message.contains("/shares") && !message.contains("/data"));
    body["code"].as_str().expect("código").to_owned()
}

async fn err_message(client: &Client, tool: &str, args: Value) -> (String, String) {
    let result = call(client, tool, args).await;
    let code = err(&result);
    let body: Value = serde_json::from_str(&first_text(&result)).expect("JSON");
    (
        code,
        body["message"].as_str().unwrap_or_default().to_owned(),
    )
}

async fn create_token(app: &TestApp, session: &Session) -> (String, String) {
    let resp = app
        .send(
            Req::post("/api/v1/me/tokens")
                .session(session)
                .json(json!({ "name": "pruebas" })),
        )
        .await;
    assert_eq!(resp.status, StatusCode::CREATED, "{}", resp.text());
    let body = resp.json();
    (
        body["id"].as_str().expect("id").to_owned(),
        body["token"].as_str().expect("token").to_owned(),
    )
}

async fn token_list(app: &TestApp, session: &Session) -> Value {
    app.send(Req::get("/api/v1/me/tokens").session(session))
        .await
        .json()
}

const INITIALIZE: &str = r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"prueba","version":"1"}}}"#;

/// `POST /mcp` crudo por el router (sin TCP), con `initialize`.
fn raw_initialize() -> Req {
    Req::post("/mcp")
        .header("host", "localhost")
        .header("content-type", "application/json")
        .header("accept", "application/json, text/event-stream")
        .body(INITIALIZE)
}

fn bearer(req: Req, token: &str) -> Req {
    req.header("authorization", &format!("Bearer {token}"))
}

// --- Protocolo y autenticación --------------------------------------------------------

#[tokio::test]
async fn initialize_lists_exactly_the_ten_tools() {
    let fx = EditFixture::new().await;
    let (_, token) = create_token(&fx.app, &fx.admin).await;
    let url = serve(fx.app.state.clone()).await;
    let client = connect(&url, &token).await;
    let info = client.peer_info().expect("información del servidor");
    assert_eq!(
        info.server_info.as_ref().map(|i| i.name.as_str()),
        Some("discodrilo")
    );
    assert!(info.capabilities.tools.is_some());

    let tools = client.list_all_tools().await.expect("tools/list");
    let mut names: Vec<String> = tools.iter().map(|t| t.name.to_string()).collect();
    names.sort();
    assert_eq!(names, discodrilo::mcp::TOOL_NAMES);
    for tool in &tools {
        let description = tool.description.as_deref().unwrap_or_default();
        assert!(description.len() > 40, "{}: {description}", tool.name);
        let schema = Value::Object((*tool.input_schema).clone());
        assert_eq!(schema["type"], "object", "{}", tool.name);
        // Todas salvo read_file devuelven el JSON de REST con outputSchema.
        assert_eq!(
            tool.output_schema.is_some(),
            tool.name != "read_file",
            "{}",
            tool.name
        );
        let read_only = tool
            .annotations
            .as_ref()
            .and_then(|a| a.read_only_hint)
            .unwrap_or(false);
        let reader = ["list_shares", "list_dir", "search", "get_info", "read_file"]
            .contains(&tool.name.as_ref());
        assert_eq!(read_only, reader, "{}", tool.name);
    }
    let write = tools
        .iter()
        .find(|t| t.name == "write_file")
        .expect("write_file");
    let schema = Value::Object((*write.input_schema).clone());
    for field in ["share_id", "path", "content", "encoding", "overwrite"] {
        assert!(schema["properties"].get(field).is_some(), "{field}");
    }
    client.cancel().await.expect("cierra");
}

#[tokio::test]
async fn missing_invalid_and_revoked_tokens_are_401() {
    let fx = EditFixture::new().await;
    let app = &fx.app;
    let (token_id, token) = create_token(app, &fx.editor).await;

    let unauthorized = |resp: &common::Resp| {
        app.assert_error(resp, StatusCode::UNAUTHORIZED, "UNAUTHENTICATED");
        let challenge = resp.header("www-authenticate").expect("WWW-Authenticate");
        assert!(challenge.starts_with("Bearer"), "{challenge}");
        assert_eq!(resp.header("cache-control"), Some("no-store"));
    };
    unauthorized(&app.send(raw_initialize()).await);
    unauthorized(&app.send(bearer(raw_initialize(), "dsc_no-existe")).await);
    unauthorized(&app.send(bearer(raw_initialize(), "otro")).await);
    unauthorized(
        &app.send(raw_initialize().header("authorization", &format!("Basic {token}")))
            .await,
    );
    // La cookie de sesión (con CSRF) nunca vale en /mcp.
    unauthorized(&app.send(raw_initialize().session(&fx.editor)).await);

    // Con el token correcto responde.
    let resp = app.send(bearer(raw_initialize(), &token)).await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    assert_eq!(resp.header("cache-control"), Some("no-store"));
    assert!(resp.text().contains("discodrilo"));

    // Revocado → 401.
    let revoked = app
        .send(Req::delete(&format!("/api/v1/me/tokens/{token_id}")).session(&fx.editor))
        .await;
    assert_eq!(revoked.status, StatusCode::NO_CONTENT);
    unauthorized(&app.send(bearer(raw_initialize(), &token)).await);

    // El cliente rmcp tampoco puede conectarse.
    let url = serve(app.state.clone()).await;
    assert!(try_connect(&url, &token).await.is_err());
    assert!(try_connect(&url, "dsc_inventado").await.is_err());
}

#[tokio::test]
async fn origin_setup_methods_and_body_limit() {
    let fresh = TestApp::new().await;
    let resp = fresh.send(bearer(raw_initialize(), "dsc_x")).await;
    fresh.assert_error(&resp, StatusCode::CONFLICT, "SETUP_REQUIRED");
    // Ninguna respuesta de /mcp se guarda en caché, tampoco los rechazos.
    let no_store = |resp: &common::Resp| {
        assert_eq!(
            resp.header("cache-control"),
            Some("no-store"),
            "{}",
            resp.status
        );
    };
    no_store(&resp);

    let fx = EditFixture::new().await;
    let app = &fx.app;
    let (_, token) = create_token(app, &fx.editor).await;
    // Origin ajeno → 403 aunque el token sea válido.
    let resp = app
        .send(bearer(raw_initialize(), &token).header("origin", "https://malo.example"))
        .await;
    app.assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");
    no_store(&resp);
    // Origin del propio host → se atiende.
    let resp = app
        .send(bearer(raw_initialize(), &token).header("origin", "http://LOCALHOST"))
        .await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    // Detrás de un proxy de confianza cuenta X-Forwarded-Host.
    let proxied = TestApp::with_env(&[("TRUSTED_PROXIES", "10.0.0.1")]).await;
    let admin = proxied.setup_admin().await;
    let (_, proxied_token) = create_token(&proxied, &admin).await;
    let behind = |origin: &str| {
        bearer(raw_initialize(), &proxied_token)
            .peer_ip("10.0.0.1")
            .header("x-forwarded-host", "archivos.casa")
            .header("origin", origin)
    };
    assert_eq!(
        proxied.send(behind("https://archivos.casa")).await.status,
        StatusCode::OK
    );
    assert_eq!(
        proxied.send(behind("http://localhost")).await.status,
        StatusCode::FORBIDDEN
    );

    // Sin sesiones: GET (SSE) y DELETE no existen.
    for method in [axum::http::Method::GET, axum::http::Method::DELETE] {
        let resp = app
            .send(bearer(
                Req::new(method.clone(), "/mcp").header("host", "localhost"),
                &token,
            ))
            .await;
        assert_eq!(resp.status, StatusCode::METHOD_NOT_ALLOWED, "{method}");
        no_store(&resp);
    }

    // Más de 16 MiB → 413.
    let big = vec![b' '; 16 * MIB + 1];
    let resp = app
        .send(
            bearer(Req::post("/mcp"), &token)
                .header("content-type", "application/json")
                .header("accept", "application/json, text/event-stream")
                .header("content-length", &big.len().to_string())
                .body(big),
        )
        .await;
    app.assert_error(&resp, StatusCode::PAYLOAD_TOO_LARGE, "PAYLOAD_TOO_LARGE");
    no_store(&resp);
}

#[tokio::test]
async fn concurrent_requests_are_limited() {
    let fx = EditFixture::new().await;
    let app = &fx.app;
    let (_, token) = create_token(app, &fx.editor).await;
    // Se ocupan todos los turnos como si hubiera 8 peticiones en curso.
    let slots = app.state.mcp_slots.clone();
    let held = slots
        .clone()
        .acquire_many_owned(discodrilo::mcp::MAX_CONCURRENT_REQUESTS as u32)
        .await
        .expect("turnos");
    let started = Instant::now();
    let resp = app.send(bearer(raw_initialize(), &token)).await;
    app.assert_error(&resp, StatusCode::SERVICE_UNAVAILABLE, "SERVER_BUSY");
    assert!(started.elapsed() >= discodrilo::mcp::SLOT_WAIT);
    assert_eq!(resp.header("retry-after"), Some("5"));
    assert_eq!(resp.header("cache-control"), Some("no-store"));
    // Las peticiones rechazadas antes del límite no esperan turno.
    let resp = app.send(raw_initialize()).await;
    app.assert_error(&resp, StatusCode::UNAUTHORIZED, "UNAUTHENTICATED");
    // Libre un turno, se atiende.
    drop(held);
    let resp = app.send(bearer(raw_initialize(), &token)).await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    assert_eq!(
        slots.available_permits(),
        discodrilo::mcp::MAX_CONCURRENT_REQUESTS
    );
}

// --- Permisos ---------------------------------------------------------------------------

fn write_calls(share: &str) -> Vec<(&'static str, Value)> {
    vec![
        (
            "create_folder",
            json!({ "share_id": share, "parent_path": "", "name": "nueva" }),
        ),
        (
            "rename",
            json!({ "share_id": share, "path": "a.txt", "new_name": "b.txt" }),
        ),
        (
            "move",
            json!({ "share_id": share, "path": "a.txt", "destination_path": "dir" }),
        ),
        ("delete", json!({ "share_id": share, "path": "a.txt" })),
        (
            "write_file",
            json!({ "share_id": share, "path": "c.txt", "content": "hola" }),
        ),
    ]
}

fn read_calls(share: &str) -> Vec<(&'static str, Value)> {
    vec![
        ("list_dir", json!({ "share_id": share, "path": "" })),
        ("search", json!({ "share_id": share, "query": "a" })),
        ("get_info", json!({ "share_id": share, "path": "a.txt" })),
        ("read_file", json!({ "share_id": share, "path": "a.txt" })),
    ]
}

#[tokio::test]
async fn viewer_cannot_use_any_write_tool() {
    let fx = EditFixture::new().await;
    fx.put("a.txt", b"hola");
    fx.mkdir("dir");
    let (_, token) = create_token(&fx.app, &fx.viewer).await;
    let url = serve(fx.app.state.clone()).await;
    let client = connect(&url, &token).await;
    for (tool, args) in write_calls(&fx.peliculas) {
        assert_eq!(err(&call(&client, tool, args).await), "FORBIDDEN", "{tool}");
    }
    for (tool, args) in read_calls(&fx.peliculas) {
        let result = call(&client, tool, args).await;
        assert_ne!(
            result.is_error,
            Some(true),
            "{tool}: {}",
            first_text(&result)
        );
    }
    assert_eq!(fx.read("a.txt"), b"hola");
    assert!(!fx.disk("c.txt").exists() && !fx.disk("nueva").exists());
}

#[tokio::test]
async fn share_without_access_is_forbidden_and_unknown_is_not_found() {
    let fx = EditFixture::new().await;
    fx.put("a.txt", b"hola");
    let (_, token) = create_token(&fx.app, &fx.outsider).await;
    let url = serve(fx.app.state.clone()).await;
    let client = connect(&url, &token).await;
    let listed = ok(&call(&client, "list_shares", json!({})).await);
    assert_eq!(listed, json!({ "shares": [] }));
    for (tool, args) in read_calls(&fx.peliculas)
        .into_iter()
        .chain(write_calls(&fx.peliculas))
    {
        assert_eq!(err(&call(&client, tool, args).await), "FORBIDDEN", "{tool}");
    }
    for (tool, args) in read_calls("no-existe")
        .into_iter()
        .chain(write_calls("no-existe"))
    {
        assert_eq!(err(&call(&client, tool, args).await), "NOT_FOUND", "{tool}");
    }
}

/// Una carpeta quitada (ADR 0034) deja de existir en la llamada siguiente, también para
/// un cliente ya conectado y para el admin.
#[tokio::test]
async fn removed_share_is_not_found() {
    let fx = EditFixture::new().await;
    fx.put("a.txt", b"hola");
    let (_, editor) = create_token(&fx.app, &fx.editor).await;
    let (_, admin) = create_token(&fx.app, &fx.admin).await;
    let url = serve(fx.app.state.clone()).await;
    let clients = [connect(&url, &editor).await, connect(&url, &admin).await];
    let list = json!({ "share_id": fx.peliculas, "path": "" });
    for client in &clients {
        ok(&call(client, "list_dir", list.clone()).await);
    }
    let resp = fx.app.remove_share(&fx.admin, &fx.peliculas).await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT);
    for client in &clients {
        let listed = ok(&call(client, "list_shares", json!({})).await);
        let shares = listed["shares"].as_array().expect("shares");
        assert!(shares.iter().all(|s| s["id"] != fx.peliculas.as_str()));
        for (tool, args) in read_calls(&fx.peliculas)
            .into_iter()
            .chain(write_calls(&fx.peliculas))
        {
            assert_eq!(err(&call(client, tool, args).await), "NOT_FOUND", "{tool}");
        }
    }
    assert_eq!(fx.read("a.txt"), b"hola");
}

/// Una carpeta que se comparte aparte se protege igual que por la web (ADR 0034 §12).
#[tokio::test]
async fn a_folder_shared_on_its_own_cannot_be_changed_from_its_disk() {
    let fx = EditFixture::new().await;
    fx.mkdir("series/anime");
    fx.mkdir("docs");
    let resp = fx.app.add_share(&fx.admin, "peliculas", "series").await;
    assert_eq!(resp.status, StatusCode::CREATED, "{}", resp.text());
    let (_, editor) = create_token(&fx.app, &fx.editor).await;
    let url = serve(fx.app.state.clone()).await;
    let client = connect(&url, &editor).await;
    let share = &fx.peliculas;
    for (tool, args) in [
        (
            "rename",
            json!({ "share_id": share, "path": "series", "new_name": "otra" }),
        ),
        (
            "move",
            json!({ "share_id": share, "path": "series", "destination_path": "docs" }),
        ),
        ("delete", json!({ "share_id": share, "path": "series" })),
    ] {
        assert_eq!(err(&call(&client, tool, args).await), "CONFLICT", "{tool}");
    }
    assert!(fx.disk("series/anime").is_dir());
}

#[tokio::test]
async fn read_only_mount_blocks_writes_even_for_admin() {
    let fx = EditFixture::new().await;
    fx.put("a.txt", b"hola");
    fx.mkdir("dir");
    let (_, editor) = create_token(&fx.app, &fx.editor).await;
    let (_, admin) = create_token(&fx.app, &fx.admin).await;
    let peliculas = fx.peliculas.clone();
    fx.app.mark_read_only(&peliculas);
    let url = serve(fx.app.state.clone()).await;
    for token in [editor, admin] {
        let client = connect(&url, &token).await;
        for (tool, args) in write_calls(&peliculas) {
            assert_eq!(
                err(&call(&client, tool, args).await),
                "SHARE_READ_ONLY",
                "{tool}"
            );
        }
        for (tool, args) in read_calls(&peliculas) {
            let result = call(&client, tool, args).await;
            assert_ne!(result.is_error, Some(true), "{tool}");
        }
        let shares = ok(&call(&client, "list_shares", json!({})).await);
        let share = shares["shares"]
            .as_array()
            .expect("shares")
            .iter()
            .find(|s| s["id"] == peliculas.as_str())
            .cloned()
            .expect("peliculas");
        assert_eq!(share["read_only"], true);
    }
    assert_eq!(fx.read("a.txt"), b"hola");
}

#[tokio::test]
async fn revoked_permission_and_token_take_effect_on_the_next_call() {
    let fx = EditFixture::new().await;
    fx.put("a.txt", b"hola");
    let app = &fx.app;
    let (token_id, token) = create_token(app, &fx.editor).await;
    assert_eq!(
        token_list(app, &fx.editor).await["tokens"][0]["last_used_at"],
        Value::Null
    );
    let url = serve(app.state.clone()).await;
    let client = connect(&url, &token).await;
    let args = json!({ "share_id": fx.peliculas, "path": "" });
    ok(&call(&client, "list_dir", args.clone()).await);
    assert_eq!(
        token_list(app, &fx.editor).await["tokens"][0]["last_used_at"],
        "2026-12-06T12:00:00.000Z"
    );
    // last_used_at avanza como mucho una vez por minuto.
    app.advance(time::Duration::minutes(2));
    ok(&call(&client, "list_dir", args.clone()).await);
    assert_eq!(
        token_list(app, &fx.editor).await["tokens"][0]["last_used_at"],
        "2026-12-06T12:02:00.000Z"
    );

    // Se retira el permiso: la misma conexión ya no puede.
    let resp = app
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
    assert_eq!(
        err(&call(&client, "list_dir", args.clone()).await),
        "FORBIDDEN"
    );
    assert_eq!(
        ok(&call(&client, "list_shares", json!({})).await),
        json!({ "shares": [] })
    );

    // Se revoca el token: la siguiente llamada falla con 401.
    let revoked = app
        .send(Req::delete(&format!("/api/v1/me/tokens/{token_id}")).session(&fx.editor))
        .await;
    assert_eq!(revoked.status, StatusCode::NO_CONTENT);
    let failure = try_call(&client, "list_shares", json!({}))
        .await
        .expect_err("token revocado");
    assert!(
        failure.contains("401") || failure.to_lowercase().contains("auth"),
        "{failure}"
    );
}

// --- Paridad con REST -------------------------------------------------------------------

#[tokio::test]
async fn read_tools_match_rest() {
    let fx = EditFixture::new().await;
    fx.put("Películas/Año nuevo.mkv", b"video");
    fx.put("Películas/año.srt", b"subtitulos");
    fx.put("notas.txt", b"hola");
    fx.mkdir("vacía");
    let app = &fx.app;
    let (_, token) = create_token(app, &fx.editor).await;
    let url = serve(app.state.clone()).await;
    let client = connect(&url, &token).await;
    let editor = &fx.editor;
    let rest = |uri: String| async move {
        let resp = app.send(Req::get(&uri).session(editor)).await;
        assert_eq!(resp.status, StatusCode::OK, "{uri}: {}", resp.text());
        resp.json()
    };

    let mcp = ok(&call(
        &client,
        "list_dir",
        json!({ "share_id": fx.peliculas, "path": "Películas", "sort": "size", "order": "desc" }),
    )
    .await);
    let uri = format!(
        "{}&sort=size&order=desc",
        share_url(&fx.peliculas, "entries", "Películas")
    );
    assert_eq!(mcp, rest(uri).await);

    // Paginación con cursor.
    let page = ok(&call(
        &client,
        "list_dir",
        json!({ "share_id": fx.peliculas, "path": "", "limit": 1 }),
    )
    .await);
    let cursor = page["next_cursor"].as_str().expect("cursor").to_owned();
    assert_eq!(
        page,
        rest(format!(
            "{}&limit=1",
            share_url(&fx.peliculas, "entries", "")
        ))
        .await
    );
    let next = ok(&call(
        &client,
        "list_dir",
        json!({ "share_id": fx.peliculas, "path": "", "limit": 1, "cursor": cursor }),
    )
    .await);
    assert_eq!(
        next,
        rest(format!(
            "{}&limit=1&cursor={}",
            share_url(&fx.peliculas, "entries", ""),
            encode(&cursor)
        ))
        .await
    );

    for path in ["", "notas.txt", "Películas", "vacía"] {
        let mcp = ok(&call(
            &client,
            "get_info",
            json!({ "share_id": fx.peliculas, "path": path }),
        )
        .await);
        assert_eq!(
            mcp,
            rest(share_url(&fx.peliculas, "info", path)).await,
            "{path}"
        );
    }

    let mcp = ok(&call(
        &client,
        "search",
        json!({ "share_id": fx.peliculas, "query": "ANO" }),
    )
    .await);
    assert_eq!(mcp["results"].as_array().map(Vec::len), Some(2));
    assert_eq!(
        mcp,
        rest(format!("/api/v1/shares/{}/search?q=ANO", fx.peliculas)).await
    );

    // list_shares: el espacio libre puede cambiar entre llamadas.
    let strip = |mut v: Value| {
        for share in v["shares"].as_array_mut().expect("shares") {
            share["free_bytes"] = Value::Null;
        }
        v
    };
    let mcp = ok(&call(&client, "list_shares", json!({})).await);
    assert_eq!(strip(mcp), strip(rest("/api/v1/shares".into()).await));

    // Mismos errores que REST.
    let (code, message) = err_message(
        &client,
        "list_dir",
        json!({ "share_id": fx.peliculas, "path": "notas.txt" }),
    )
    .await;
    let resp = app
        .send(Req::get(&share_url(&fx.peliculas, "entries", "notas.txt")).session(&fx.editor))
        .await;
    assert_eq!(code, resp.json()["error"]["code"]);
    assert_eq!(message, resp.json()["error"]["message"]);
    for (args, expected) in [
        (
            json!({ "share_id": fx.peliculas, "path": "../fuera" }),
            "INVALID_INPUT",
        ),
        (
            json!({ "share_id": fx.peliculas, "path": ".discodrilo" }),
            "NOT_FOUND",
        ),
        (
            json!({ "share_id": fx.peliculas, "path": "no-existe" }),
            "NOT_FOUND",
        ),
        (
            json!({ "share_id": fx.peliculas, "path": "", "sort": "peso" }),
            "INVALID_INPUT",
        ),
        (
            json!({ "share_id": fx.peliculas, "path": "", "limit": 0 }),
            "INVALID_INPUT",
        ),
        // Argumentos que no encajan con el esquema.
        (json!({ "path": "" }), "INVALID_INPUT"),
        (
            json!({ "share_id": fx.peliculas, "otro": 1 }),
            "INVALID_INPUT",
        ),
    ] {
        assert_eq!(
            err(&call(&client, "list_dir", args.clone()).await),
            expected,
            "{args}"
        );
    }
}

// --- Gestión y papelera ------------------------------------------------------------------

#[tokio::test]
async fn manage_tools_and_delete_goes_to_trash() {
    let fx = EditFixture::new().await;
    fx.put("a.txt", b"hola");
    fx.mkdir("destino");
    let app = &fx.app;
    let (_, token) = create_token(app, &fx.editor).await;
    let url = serve(app.state.clone()).await;
    let client = connect(&url, &token).await;
    let share = fx.peliculas.as_str();

    let created = ok(&call(
        &client,
        "create_folder",
        json!({ "share_id": share, "parent_path": "destino", "name": "nueva" }),
    )
    .await);
    assert_eq!(created["path"], "destino/nueva");
    assert_eq!(created["kind"], "dir");
    assert!(fx.disk("destino/nueva").is_dir());
    for name in ["mala\\barra", ".oculta", "a/b"] {
        assert_eq!(
            err(&call(
                &client,
                "create_folder",
                json!({ "share_id": share, "parent_path": "", "name": name }),
            )
            .await),
            "INVALID_INPUT",
            "{name}"
        );
    }

    let renamed = ok(&call(
        &client,
        "rename",
        json!({ "share_id": share, "path": "a.txt", "new_name": "b.txt" }),
    )
    .await);
    assert_eq!(renamed["path"], "b.txt");
    fx.put("c.txt", b"c");
    assert_eq!(
        err(&call(
            &client,
            "rename",
            json!({ "share_id": share, "path": "c.txt", "new_name": "b.txt" }),
        )
        .await),
        "CONFLICT"
    );

    let moved = ok(&call(
        &client,
        "move",
        json!({ "share_id": share, "path": "b.txt", "destination_path": "destino" }),
    )
    .await);
    assert_eq!(
        moved,
        json!({ "path": "b.txt", "new_path": "destino/b.txt" })
    );
    assert_eq!(fx.read("destino/b.txt"), b"hola");
    assert_eq!(
        err(&call(
            &client,
            "move",
            json!({ "share_id": share, "path": "c.txt", "destination_path": "no-existe" }),
        )
        .await),
        "NOT_FOUND"
    );

    let deleted = ok(&call(
        &client,
        "delete",
        json!({ "share_id": share, "path": "destino/b.txt" }),
    )
    .await);
    assert_eq!(deleted["path"], "destino/b.txt");
    let entry_id = deleted["entry_id"].as_str().expect("entry_id");
    assert!(!fx.disk("destino/b.txt").exists());
    let trash = app
        .send(Req::get(&fx.url("trash")).session(&fx.editor))
        .await
        .json();
    let entries = trash["entries"].as_array().expect("papelera");
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0]["id"], entry_id);
    assert_eq!(entries[0]["original_path"], "destino/b.txt");
    assert_eq!(
        err(&call(&client, "delete", json!({ "share_id": share, "path": "" })).await),
        "INVALID_INPUT"
    );
}

// --- read_file ------------------------------------------------------------------------------

#[tokio::test]
async fn read_file_text_limits_and_binaries() {
    let fx = EditFixture::new().await;
    fx.put("bom.txt", "\u{feff}año €".as_bytes());
    fx.put("justo.txt", &vec![b'a'; MIB]);
    fx.put("grande.txt", &vec![b'a'; MIB + 1]);
    fx.put("imagen.png", b"\x89PNG\r\n\x1a\n\0\0\0");
    fx.put("latin1.txt", b"a\xf1o");
    fx.put("excel.csv", b"\xFF\xFEa\0\xf1\0o\0");
    fx.put("controles.txt", b"a\xf1o\x01\x02");
    fx.put("falso.pdf", b"solo texto");
    fx.mkdir("carpeta");
    let (_, token) = create_token(&fx.app, &fx.viewer).await;
    let url = serve(fx.app.state.clone()).await;
    let client = connect(&url, &token).await;
    let read = |path: &'static str| {
        let args = json!({ "share_id": fx.peliculas, "path": path });
        let client = &client;
        async move { call(client, "read_file", args).await }
    };

    let result = read("bom.txt").await;
    assert_ne!(result.is_error, Some(true));
    assert_eq!(first_text(&result), "año €");
    assert_eq!(result.content.len(), 1);
    // La extensión no decide: un .pdf con texto se lee como texto.
    assert_eq!(first_text(&read("falso.pdf").await), "solo texto");
    assert_eq!(first_text(&read("justo.txt").await).len(), MIB);
    assert_eq!(err(&read("grande.txt").await), "PAYLOAD_TOO_LARGE");
    // Textos de Windows: codificación antigua y «Texto Unicode» (ADR 0028 §18).
    assert_eq!(first_text(&read("latin1.txt").await), "año");
    assert_eq!(first_text(&read("excel.csv").await), "año");
    for binary in ["imagen.png", "controles.txt"] {
        let result = read(binary).await;
        assert_eq!(err(&result), "UNSUPPORTED_FILE_TYPE", "{binary}");
        assert!(first_text(&result).contains("binario"));
    }
    assert_eq!(err(&read("carpeta").await), "INVALID_INPUT");
    assert_eq!(err(&read("no-existe.txt").await), "NOT_FOUND");
    assert_eq!(err(&read(".discodrilo/x").await), "NOT_FOUND");
    assert_eq!(err(&read("../x").await), "INVALID_INPUT");
}

#[cfg(unix)]
#[tokio::test]
async fn read_file_does_not_follow_symlinks_out_of_the_share() {
    let fx = EditFixture::new().await;
    let outside = tempfile::tempdir().expect("fuera");
    std::fs::write(outside.path().join("secreto.txt"), b"secreto").expect("archivo");
    std::os::unix::fs::symlink(outside.path().join("secreto.txt"), fx.disk("enlace.txt"))
        .expect("symlink");
    let (_, token) = create_token(&fx.app, &fx.editor).await;
    let url = serve(fx.app.state.clone()).await;
    let client = connect(&url, &token).await;
    let result = call(
        &client,
        "read_file",
        json!({ "share_id": fx.peliculas, "path": "enlace.txt" }),
    )
    .await;
    assert_eq!(err(&result), "FORBIDDEN");
    assert!(!first_text(&result).contains("secreto"));
}

// --- write_file -----------------------------------------------------------------------------

#[tokio::test]
async fn write_file_creates_conflicts_and_overwrites() {
    let fx = EditFixture::new().await;
    fx.mkdir("docs/carpeta");
    let (_, token) = create_token(&fx.app, &fx.editor).await;
    let url = serve(fx.app.state.clone()).await;
    let client = connect(&url, &token).await;
    let share = fx.peliculas.as_str();
    let write = |args: Value| {
        let client = &client;
        async move { call(client, "write_file", args).await }
    };

    let written =
        ok(&write(json!({ "share_id": share, "path": "docs/nota.txt", "content": "año" })).await);
    assert_eq!(
        written,
        json!({ "path": "docs/nota.txt", "bytes_written": 4 })
    );
    assert_eq!(fx.read("docs/nota.txt"), "año".as_bytes());

    // Existe y sin overwrite → CONFLICT sin tocarlo.
    let result =
        write(json!({ "share_id": share, "path": "docs/nota.txt", "content": "otro" })).await;
    assert_eq!(err(&result), "CONFLICT");
    assert_eq!(fx.read("docs/nota.txt"), "año".as_bytes());

    // overwrite: true reemplaza un archivo regular.
    ok(&write(json!({
        "share_id": share, "path": "docs/nota.txt", "content": "nuevo", "overwrite": true
    }))
    .await);
    assert_eq!(fx.read("docs/nota.txt"), b"nuevo");

    // Ni con overwrite se reemplaza una carpeta.
    let result = write(json!({
        "share_id": share, "path": "docs/carpeta", "content": "x", "overwrite": true
    }))
    .await;
    assert_eq!(err(&result), "CONFLICT");
    assert!(fx.disk("docs/carpeta").is_dir());

    // Base64 con bytes binarios.
    let bytes: Vec<u8> = (0..=255).collect();
    let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
    let written = ok(&write(json!({
        "share_id": share, "path": "docs/bin.dat", "content": encoded, "encoding": "base64"
    }))
    .await);
    assert_eq!(written["bytes_written"], 256);
    assert_eq!(fx.read("docs/bin.dat"), bytes);
    // Base64 MIME (líneas de 76 caracteres con CRLF).
    let mime = base64::engine::general_purpose::STANDARD
        .encode(&bytes)
        .as_bytes()
        .chunks(76)
        .map(|line| std::str::from_utf8(line).expect("ASCII"))
        .collect::<Vec<_>>()
        .join("\r\n");
    let written = ok(&write(json!({
        "share_id": share, "path": "docs/mime.dat", "content": mime, "encoding": "base64"
    }))
    .await);
    assert_eq!(written["bytes_written"], 256);
    assert_eq!(fx.read("docs/mime.dat"), bytes);

    // El padre debe existir.
    let result = write(json!({ "share_id": share, "path": "no/existe.txt", "content": "x" })).await;
    assert_eq!(err(&result), "NOT_FOUND");
    assert!(!fx.disk("no").exists());
    // Un padre que es un archivo no es una carpeta.
    assert_eq!(
        err(&write(json!({ "share_id": share, "path": "docs/nota.txt/x", "content": "x" })).await),
        "INVALID_INPUT"
    );

    // Excluidos, ocultos, traversal y nombres no válidos → INVALID_INPUT.
    for path in [
        "docs/.DS_Store",
        "Thumbs.db",
        "docs/DESKTOP.INI",
        "docs/._nota.txt",
        ".discodrilo/uploads/x",
        "docs/.oculto",
        "../fuera.txt",
        "docs/../../fuera.txt",
        "/absoluta.txt",
        "docs/mala\\barra.txt",
        "",
    ] {
        let result = write(json!({ "share_id": share, "path": path, "content": "x" })).await;
        assert_eq!(err(&result), "INVALID_INPUT", "{path}");
    }
    assert!(!fx.app.shares_dir().join("fuera.txt").exists());

    // Base64 inválido y encoding desconocido.
    let result = write(json!({
        "share_id": share, "path": "docs/b.dat", "content": "%%%", "encoding": "base64"
    }))
    .await;
    assert_eq!(err(&result), "INVALID_INPUT");
    let result = write(json!({
        "share_id": share, "path": "docs/b.dat", "content": "x", "encoding": "latin1"
    }))
    .await;
    assert_eq!(err(&result), "INVALID_INPUT");
    assert!(!fx.disk("docs/b.dat").exists());

    // No quedan restos de staging.
    let staging = fx.disk(".discodrilo/uploads");
    let left = std::fs::read_dir(&staging).map(|d| d.count()).unwrap_or(0);
    assert_eq!(left, 0, "staging vacío");
}

#[tokio::test]
async fn write_file_size_limits() {
    let fx = EditFixture::new().await;
    let (_, token) = create_token(&fx.app, &fx.editor).await;
    let url = serve(fx.app.state.clone()).await;
    let client = connect(&url, &token).await;
    let share = fx.peliculas.as_str();
    let limit = 10 * MIB;

    let exact = base64::engine::general_purpose::STANDARD.encode(vec![7u8; limit]);
    let written = ok(&call(
        &client,
        "write_file",
        json!({ "share_id": share, "path": "justo.bin", "content": exact, "encoding": "base64" }),
    )
    .await);
    assert_eq!(written["bytes_written"], limit);
    assert_eq!(fx.read("justo.bin").len(), limit);

    let over = base64::engine::general_purpose::STANDARD.encode(vec![7u8; limit + 1]);
    let result = call(
        &client,
        "write_file",
        json!({ "share_id": share, "path": "grande.bin", "content": over, "encoding": "base64" }),
    )
    .await;
    assert_eq!(err(&result), "PAYLOAD_TOO_LARGE");
    let result = call(
        &client,
        "write_file",
        json!({ "share_id": share, "path": "grande.txt", "content": "a".repeat(limit + 1) }),
    )
    .await;
    assert_eq!(err(&result), "PAYLOAD_TOO_LARGE");
    assert!(!fx.disk("grande.bin").exists() && !fx.disk("grande.txt").exists());
}

// --- PDF (ADR 0022 y 0029) ------------------------------------------------------------------

/// PDF con estos objetos (`1 0 obj` es el primero, el catálogo) y tabla xref
/// correcta. `trailer_extra` se añade al tráiler.
fn assemble_pdf(objects: &[Vec<u8>], trailer_extra: &str) -> Vec<u8> {
    let mut pdf = b"%PDF-1.4\n".to_vec();
    let mut offsets = Vec::new();
    for (i, object) in objects.iter().enumerate() {
        offsets.push(pdf.len());
        pdf.extend_from_slice(format!("{} 0 obj\n", i + 1).as_bytes());
        pdf.extend_from_slice(object);
        pdf.extend_from_slice(b"\nendobj\n");
    }
    let xref = pdf.len();
    pdf.extend_from_slice(format!("xref\n0 {}\n", objects.len() + 1).as_bytes());
    pdf.extend_from_slice(b"0000000000 65535 f \n");
    for offset in offsets {
        pdf.extend_from_slice(format!("{offset:010} 00000 n \n").as_bytes());
    }
    pdf.extend_from_slice(
        format!(
            "trailer\n<< /Size {} /Root 1 0 R{trailer_extra} >>\nstartxref\n{xref}\n%%EOF\n",
            objects.len() + 1
        )
        .as_bytes(),
    );
    pdf
}

/// Objeto stream con este diccionario (sin `/Length`, que se añade) y datos.
fn stream_object(dict: &str, data: &[u8]) -> Vec<u8> {
    let mut object = format!("<< {dict} /Length {} >>\nstream\n", data.len()).into_bytes();
    object.extend_from_slice(data);
    object.extend_from_slice(b"\nendstream");
    object
}

fn zlib(data: &[u8]) -> Vec<u8> {
    let mut encoder = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::best());
    encoder.write_all(data).expect("comprime");
    encoder.finish().expect("comprime")
}

/// Catálogo, páginas y una página con `resources` y el contenido en el objeto 4.
fn page_objects(resources: &str) -> Vec<Vec<u8>> {
    vec![
        b"<< /Type /Catalog /Pages 2 0 R >>".to_vec(),
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_vec(),
        format!(
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources {resources} /Contents 4 0 R >>"
        )
        .into_bytes(),
    ]
}

const FONT_RESOURCES: &str = "<< /Font << /F1 5 0 R >> >>";
const FONT: &[u8] =
    b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";

/// PDF de una página con `content` comprimido como contenido.
fn build_pdf(content: &[u8], trailer_extra: &str) -> Vec<u8> {
    let mut objects = page_objects(FONT_RESOURCES);
    objects.push(stream_object("/Filter /FlateDecode", &zlib(content)));
    objects.push(FONT.to_vec());
    assemble_pdf(&objects, trailer_extra)
}

fn text_ops(text: &[u8]) -> Vec<u8> {
    let mut ops = b"BT /F1 24 Tf 72 700 Td (".to_vec();
    ops.extend_from_slice(text);
    ops.extend_from_slice(b") Tj ET\n");
    ops
}

fn text_pdf(text: &[u8]) -> Vec<u8> {
    build_pdf(&text_ops(text), "")
}

/// Hallazgo A1: un Form XObject que se dibuja a sí mismo (`/X1 Do`).
/// `pdf-extract` recurre sin límite y desborda la pila.
fn xobject_cycle_pdf() -> Vec<u8> {
    let mut objects = page_objects("<< /XObject << /X1 5 0 R >> >>");
    objects.push(stream_object("", b"/X1 Do"));
    objects.push(stream_object(
        "/Type /XObject /Subtype /Form /BBox [0 0 10 10] /Resources << /XObject << /X1 5 0 R >> >>",
        b"/X1 Do",
    ));
    let pdf = assemble_pdf(&objects, "");
    assert!(pdf.len() < 1024, "{} bytes", pdf.len());
    pdf
}

/// Hallazgo A2: 12 niveles de Form XObject, cada uno dibuja 10 veces el siguiente
/// (10¹² llamadas): no termina nunca.
fn xobject_fan_out_pdf() -> Vec<u8> {
    const LEVELS: usize = 12;
    let mut objects = page_objects("<< /XObject << /N 5 0 R >> >>");
    objects.push(stream_object("", b"/N Do"));
    for level in 0..LEVELS {
        let id = 5 + level;
        let (resources, data) = if level + 1 < LEVELS {
            (
                format!("<< /XObject << /N {} 0 R >> >>", id + 1),
                b"/N Do ".repeat(10),
            )
        } else {
            ("<< >>".to_owned(), b"q Q".to_vec())
        };
        objects.push(stream_object(
            &format!("/Type /XObject /Subtype /Form /BBox [0 0 10 10] /Resources {resources}"),
            &data,
        ));
    }
    let pdf = assemble_pdf(&objects, "");
    assert!(pdf.len() < 4096, "{} bytes", pdf.len());
    pdf
}

#[cfg(target_os = "linux")]
/// Contenido de texto de `mib` MiB (≈ 75 MB de RAM por MiB al extraerlo).
fn bomb_content(mib: usize) -> Vec<u8> {
    let line = b"BT /F1 12 Tf 72 700 Td (xxxxxxxx) Tj ET\n";
    line.iter().copied().cycle().take(mib * MIB).collect()
}

#[cfg(target_os = "linux")]
/// Hallazgo A3: bombas de descompresión que la prevalidación léxica no veía.
fn bombs() -> Vec<(&'static str, Vec<u8>)> {
    let content = bomb_content(64);
    // FlateDecode simple.
    let single = build_pdf(&content, "");
    // Doble FlateDecode.
    let mut objects = page_objects(FONT_RESOURCES);
    objects.push(stream_object(
        "/Filter [/FlateDecode /FlateDecode]",
        &zlib(&zlib(&content)),
    ));
    objects.push(FONT.to_vec());
    let double = assemble_pdf(&objects, "");
    // Deflate crudo tras una cabecera zlib inválida (lopdf lo reintenta así).
    let mut raw = b"\x00\x00".to_vec();
    let mut encoder = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::best());
    encoder.write_all(&content).expect("comprime");
    raw.extend_from_slice(&encoder.finish().expect("comprime"));
    let mut objects = page_objects(FONT_RESOURCES);
    objects.push(stream_object("/Filter /FlateDecode", &raw));
    objects.push(FONT.to_vec());
    let raw = assemble_pdf(&objects, "");
    let bombs = vec![("simple", single), ("doble", double), ("crudo", raw)];
    for (name, pdf) in &bombs {
        assert!(
            pdf.len() < MIB,
            "{name}: la bomba cabe en el límite de entrada"
        );
    }
    bombs
}

#[tokio::test]
async fn read_file_extracts_pdf_text_and_classifies_failures() {
    let fx = EditFixture::new().await;
    // «Año de pruebas» en WinAnsi (ñ = 0xF1); la extensión no importa.
    fx.put("doc.pdf", &text_pdf(b"A\xf1o de pruebas Discodrilo"));
    fx.put("sin-extension", &text_pdf(b"Otro documento"));
    fx.put(
        "cifrado.pdf",
        &build_pdf(
            b"BT (secreto) Tj ET",
            " /Encrypt << /Filter /Standard /V 2 /R 3 >>",
        ),
    );
    fx.put("escaneo.pdf", &build_pdf(b"q 1 0 0 1 0 0 cm Q\n", ""));
    let valid = text_pdf(b"Texto de referencia para mutar");
    let mut truncated = valid.clone();
    truncated.truncate(valid.len() / 2);
    fx.put("cortado.pdf", &truncated);

    let (_, token) = create_token(&fx.app, &fx.viewer).await;
    let url = serve(fx.app.state.clone()).await;
    let client = connect(&url, &token).await;
    let read = |path: &str| {
        let args = json!({ "share_id": fx.peliculas, "path": path });
        let client = &client;
        async move { call(client, "read_file", args).await }
    };

    let result = read("doc.pdf").await;
    assert_ne!(result.is_error, Some(true), "{}", first_text(&result));
    assert!(first_text(&result).contains("Año de pruebas Discodrilo"));
    assert_eq!(result.content.len(), 1, "sin aviso de truncado");
    assert!(first_text(&read("sin-extension").await).contains("Otro documento"));

    let result = read("cifrado.pdf").await;
    assert_eq!(err(&result), "UNSUPPORTED_FILE_TYPE");
    assert!(first_text(&result).contains("cifrado"));
    let result = read("escaneo.pdf").await;
    assert_eq!(err(&result), "UNSUPPORTED_FILE_TYPE");
    assert!(first_text(&result).contains("no tiene texto"));
    let result = read("cortado.pdf").await;
    assert_eq!(err(&result), "UNSUPPORTED_FILE_TYPE");
    assert!(first_text(&result).contains("dañado"));

    // PDF mutados: error o texto, nunca una caída.
    let mut seed: u64 = 0x5eed;
    let mut next = || {
        seed = seed
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        seed >> 33
    };
    for i in 0..60 {
        let mut input = valid.clone();
        for _ in 0..(1 + next() % 8) {
            let pos = (next() as usize) % input.len();
            input[pos] = next() as u8;
        }
        let name = format!("mutado-{i}.pdf");
        fx.put(&name, &input);
        let result = read(&name).await;
        if result.is_error == Some(true) {
            assert_eq!(err(&result), "UNSUPPORTED_FILE_TYPE", "{name}");
        }
    }
    // El servidor sigue respondiendo.
    assert!(first_text(&read("doc.pdf").await).contains("Año"));
    assert_eq!(fx.app.state.pdf.available_slots(), 1);
}

/// A1: el desbordamiento de pila mata al hijo, no al servidor.
#[tokio::test]
async fn self_referencing_xobject_does_not_crash_the_server() {
    let fx = EditFixture::new().await;
    fx.put("ciclo.pdf", &xobject_cycle_pdf());
    fx.put("doc.pdf", &text_pdf(b"Documento posterior"));
    let (_, token) = create_token(&fx.app, &fx.viewer).await;
    let url = serve(fx.app.state.clone()).await;
    let client = connect(&url, &token).await;
    let read = |path: &str| {
        let args = json!({ "share_id": fx.peliculas, "path": path });
        let client = &client;
        async move { call(client, "read_file", args).await }
    };

    let result = read("ciclo.pdf").await;
    assert_eq!(err(&result), "UNSUPPORTED_FILE_TYPE");
    assert!(
        first_text(&result).contains("No se pudo extraer"),
        "{}",
        first_text(&result)
    );
    // El mismo cliente y el mismo servidor siguen funcionando.
    ok(&call(&client, "list_shares", json!({})).await);
    assert!(first_text(&read("doc.pdf").await).contains("Documento posterior"));
    assert_eq!(fx.app.state.pdf.available_slots(), 1);
}

/// `read_file` y el instante en que llegó la respuesta.
async fn timed_read(client: &Client, share: &str, path: &str) -> (CallToolResult, Instant) {
    let result = call(
        client,
        "read_file",
        json!({ "share_id": share, "path": path }),
    )
    .await;
    (result, Instant::now())
}

/// A2 y concurrencia: dos PDF que no terminan nunca se cortan por tiempo de uno en
/// uno (si se solaparan, los dos acabarían a los ~10 s y el pico sería 2); después
/// el turno está libre y otro PDF se extrae.
#[tokio::test]
async fn endless_pdfs_time_out_one_at_a_time_and_release_the_slot() {
    let fx = EditFixture::new().await;
    fx.put("abanico-1.pdf", &xobject_fan_out_pdf());
    fx.put("abanico-2.pdf", &xobject_fan_out_pdf());
    fx.put("doc.pdf", &text_pdf(b"Documento posterior"));
    let (_, token) = create_token(&fx.app, &fx.viewer).await;
    let url = serve(fx.app.state.clone()).await;
    let first = connect(&url, &token).await;
    let second = connect(&url, &token).await;
    let started = Instant::now();
    let (a, b) = tokio::join!(
        timed_read(&first, &fx.peliculas, "abanico-1.pdf"),
        timed_read(&second, &fx.peliculas, "abanico-2.pdf")
    );
    for (result, _) in [&a, &b] {
        assert_eq!(err(result), "UNSUPPORTED_FILE_TYPE");
        assert!(first_text(result).contains("No se pudo extraer"));
    }
    let mut ends = [a.1 - started, b.1 - started];
    ends.sort();
    let timeout = discodrilo::text::pdf::TIMEOUT;
    assert!(
        ends[0] >= timeout,
        "el primero acabó antes de tiempo: {ends:?}"
    );
    assert!(
        ends[0] < timeout + Duration::from_secs(5),
        "el primero tardó demasiado: {ends:?}"
    );
    assert!(
        ends[1] >= timeout * 2,
        "el segundo no esperó al primero: {ends:?}"
    );
    assert_eq!(fx.app.state.pdf.peak(), 1, "nunca dos hijos a la vez");
    assert_eq!(fx.app.state.pdf.available_slots(), 1);

    let result = call(
        &first,
        "read_file",
        json!({ "share_id": fx.peliculas, "path": "doc.pdf" }),
    )
    .await;
    assert!(
        first_text(&result).contains("Documento posterior"),
        "{}",
        first_text(&result)
    );
}

/// A3: las bombas de descompresión chocan con `RLIMIT_AS` (512 MiB) o con el tiempo
/// en el hijo; el servidor sigue vivo. Solo Linux: en Windows no hay límite de
/// memoria y la bomba crecería varios GB hasta el corte por tiempo.
#[cfg(target_os = "linux")]
#[tokio::test]
async fn decompression_bombs_are_contained_by_the_child_limits() {
    let fx = EditFixture::new().await;
    let bombs = bombs();
    for (name, pdf) in &bombs {
        fx.put(&format!("bomba-{name}.pdf"), pdf);
    }
    fx.put("doc.pdf", &text_pdf(b"Documento posterior"));
    let (_, token) = create_token(&fx.app, &fx.viewer).await;
    let url = serve(fx.app.state.clone()).await;
    let client = connect(&url, &token).await;
    let read = |path: &str| {
        let args = json!({ "share_id": fx.peliculas, "path": path });
        let client = &client;
        async move { call(client, "read_file", args).await }
    };
    for (name, _) in &bombs {
        let started = Instant::now();
        let result = read(&format!("bomba-{name}.pdf")).await;
        assert_eq!(err(&result), "UNSUPPORTED_FILE_TYPE", "{name}");
        assert!(
            started.elapsed() < discodrilo::text::pdf::TIMEOUT + Duration::from_secs(5),
            "{name}: {:?}",
            started.elapsed()
        );
    }
    ok(&call(&client, "list_shares", json!({})).await);
    assert!(first_text(&read("doc.pdf").await).contains("Documento posterior"));
}

#[tokio::test]
async fn pdf_output_is_truncated_at_one_megabyte() {
    let fx = EditFixture::new().await;
    fx.put("uno.pdf", &text_pdf(b"Primer documento"));
    fx.put("dos.pdf", &text_pdf(b"Segundo documento"));
    // ~1,9 MB de texto → se corta en 1 MB.
    fx.put("largo.pdf", &text_pdf(&vec![b'x'; 1_900_000]));
    let (_, token) = create_token(&fx.app, &fx.viewer).await;
    let url = serve(fx.app.state.clone()).await;
    let first = connect(&url, &token).await;
    let second = connect(&url, &token).await;
    let args = |path: &str| json!({ "share_id": fx.peliculas, "path": path });
    let (a, b) = tokio::join!(
        call(&first, "read_file", args("uno.pdf")),
        call(&second, "read_file", args("dos.pdf")),
    );
    assert!(first_text(&a).contains("Primer documento"));
    assert!(first_text(&b).contains("Segundo documento"));
    assert_eq!(fx.app.state.pdf.peak(), 1);

    let result = call(&first, "read_file", args("largo.pdf")).await;
    assert_ne!(result.is_error, Some(true), "{}", first_text(&result));
    assert!(first_text(&result).len() <= MIB);
    assert!(first_text(&result).len() > MIB - 16);
    let notice = result
        .content
        .get(1)
        .and_then(|c| c.as_text())
        .map(|t| t.text.clone())
        .expect("aviso de truncado");
    assert!(notice.contains("1 MB"), "{notice}");
    assert_eq!(fx.app.state.pdf.available_slots(), 1);
}
