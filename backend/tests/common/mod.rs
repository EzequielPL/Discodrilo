//! Auxiliares compartidos por las pruebas de integración: aplicación sobre
//! directorios temporales con reloj manual, peticiones con IP de cliente simulada,
//! sesiones por cookie y comprobación del formato de error común.

// Cada archivo de pruebas usa solo una parte de los auxiliares.
#![allow(dead_code)]

use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};

use axum::body::{Body, Bytes};
use axum::extract::ConnectInfo;
use axum::http::header::{CONTENT_TYPE, COOKIE, SET_COOKIE};
use axum::http::{HeaderMap, Method, Request, StatusCode};
use axum::Router;
use discodrilo::clock::Clock;
use discodrilo::config::Config;
use discodrilo::db::Db;
use discodrilo::AppState;
use http_body_util::BodyExt;
use serde_json::{json, Value};
use tempfile::TempDir;
use time::macros::datetime;
use time::OffsetDateTime;
use tower::ServiceExt;

/// Instante inicial del reloj manual.
pub const T0: OffsetDateTime = datetime!(2026-12-06 12:00 UTC);
/// IP del cliente por defecto (socket).
pub const CLIENT: &str = "192.168.1.10";

pub const ADMIN: &str = "admin";
pub const ADMIN_PASSWORD: &str = "contraseña-del-admin";

/// Shares que crean las pruebas por defecto.
pub const DEFAULT_SHARES: &[&str] = &["peliculas", "archivos"];

/// Aplicación de prueba sobre directorios temporales.
pub struct TestApp {
    pub state: AppState,
    router: Router,
    data: TempDir,
    shares: TempDir,
    env: Vec<(String, String)>,
}

impl TestApp {
    /// Aplicación sin usuarios con los shares por defecto ya añadidos y una carpeta
    /// oculta.
    pub async fn new() -> Self {
        Self::with_env(&[]).await
    }

    /// Como [`TestApp::new`] con variables de entorno adicionales.
    pub async fn with_env(env: &[(&str, &str)]) -> Self {
        let data = tempfile::tempdir().expect("directorio de datos");
        Self::build(data, env, DEFAULT_SHARES).await
    }

    /// Sobre un directorio de datos ya preparado: las mismas carpetas, sin añadir
    /// ninguna.
    pub async fn with_data(data: TempDir) -> Self {
        Self::build(data, &[], &[]).await
    }

    async fn build(data: TempDir, env: &[(&str, &str)], added: &[&str]) -> Self {
        let shares = tempfile::tempdir().expect("directorio de shares");
        for name in DEFAULT_SHARES.iter().chain([".oculto"].iter()) {
            std::fs::create_dir(shares.path().join(name)).expect("crea share");
        }
        let env: Vec<(String, String)> = env
            .iter()
            .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
            .collect();
        let state = build_state(data.path(), shares.path(), &env, Clock::manual(T0), added).await;
        Self {
            router: discodrilo::app(state.clone()),
            state,
            data,
            shares,
            env,
        }
    }

    /// Simula un reinicio: cierra la base de datos y vuelve a inicializar sobre los
    /// mismos directorios (redetecta los montajes), conservando el reloj.
    pub async fn restart(self) -> Self {
        self.restart_with(|_| {}).await
    }

    /// Como [`TestApp::restart`], ejecutando `while_stopped` sobre el directorio de
    /// shares con la aplicación parada (en Windows no se puede borrar una carpeta
    /// que el registro de shares tiene abierta).
    pub async fn restart_with(self, while_stopped: impl FnOnce(&Path)) -> Self {
        let Self {
            state,
            router,
            data,
            shares,
            env,
        } = self;
        let clock = state.clock.clone();
        state.db.close().await;
        drop(router);
        drop(state);
        while_stopped(shares.path());
        let state = build_state(data.path(), shares.path(), &env, clock, &[]).await;
        Self {
            router: discodrilo::app(state.clone()),
            state,
            data,
            shares,
            env,
        }
    }

    pub fn shares_dir(&self) -> &Path {
        self.shares.path()
    }

    pub fn data_dir(&self) -> &Path {
        self.data.path()
    }

    /// Marca un share como montado en solo lectura (simula un montaje `ro` sin
    /// privilegios para montar).
    pub fn mark_read_only(&self, share_id: &str) {
        self.state.shares.set_read_only(share_id, true);
    }

    pub fn advance(&self, by: time::Duration) {
        self.state.clock.advance(by);
    }

    pub async fn send(&self, req: Req) -> Resp {
        let mut builder = Request::builder().method(req.method).uri(&req.uri);
        for (name, value) in &req.headers {
            builder = builder.header(name.as_str(), value.as_str());
        }
        let mut request = builder.body(req.body).expect("petición válida");
        request.extensions_mut().insert(ConnectInfo(req.peer));
        let response = self
            .router
            .clone()
            .oneshot(request)
            .await
            .expect("el router no falla");
        let status = response.status();
        let headers = response.headers().clone();
        let body = response
            .into_body()
            .collect()
            .await
            .expect("cuerpo legible")
            .to_bytes();
        Resp {
            status,
            headers,
            body,
        }
    }

    /// Crea el primer admin y devuelve su sesión.
    pub async fn setup_admin(&self) -> Session {
        let resp = self
            .send(Req::post("/api/v1/setup").pre_session_csrf().json(json!({
                "username": ADMIN,
                "password": ADMIN_PASSWORD,
            })))
            .await;
        assert_eq!(resp.status, StatusCode::CREATED, "setup: {}", resp.text());
        resp.session()
    }

    pub async fn login(&self, username: &str, password: &str) -> Resp {
        self.login_from(username, password, Req::post("/api/v1/auth/login"))
            .await
    }

    /// Login con una petición base (para fijar IP o cabeceras de proxy).
    pub async fn login_from(&self, username: &str, password: &str, base: Req) -> Resp {
        self.send(base.pre_session_csrf().json(json!({
            "username": username,
            "password": password,
        })))
        .await
    }

    pub async fn login_ok(&self, username: &str, password: &str) -> Session {
        let resp = self.login(username, password).await;
        assert_eq!(resp.status, StatusCode::OK, "login: {}", resp.text());
        resp.session()
    }

    /// Crea un usuario como `admin` y devuelve su id.
    pub async fn create_user(
        &self,
        admin: &Session,
        username: &str,
        password: &str,
        role: &str,
        permissions: Value,
    ) -> String {
        let resp = self
            .send(Req::post("/api/v1/admin/users").session(admin).json(json!({
                "username": username,
                "password": password,
                "role": role,
                "permissions": permissions,
            })))
            .await;
        assert_eq!(resp.status, StatusCode::CREATED, "alta: {}", resp.text());
        resp.json()["id"]
            .as_str()
            .expect("id del usuario")
            .to_owned()
    }

    /// Añade una carpeta de un montaje; con la ruta vacía, el montaje entero.
    pub async fn add_share(&self, admin: &Session, mount: &str, path: &str) -> Resp {
        self.send(
            Req::post("/api/v1/admin/shares")
                .session(admin)
                .json(json!({ "mount": mount, "path": path })),
        )
        .await
    }

    /// Deja de compartir una carpeta.
    pub async fn remove_share(&self, admin: &Session, share_id: &str) -> Resp {
        self.send(Req::delete(&format!("/api/v1/admin/shares/{share_id}")).session(admin))
            .await
    }

    /// Ids de los shares por nombre, según `GET /admin/shares`.
    pub async fn share_ids(&self, admin: &Session) -> HashMap<String, String> {
        let resp = self
            .send(Req::get("/api/v1/admin/shares").session(admin))
            .await;
        assert_eq!(resp.status, StatusCode::OK);
        resp.json()["shares"]
            .as_array()
            .expect("lista de shares")
            .iter()
            .map(|s| {
                (
                    s["name"].as_str().expect("nombre").to_owned(),
                    s["id"].as_str().expect("id").to_owned(),
                )
            })
            .collect()
    }

    /// Estado de `GET /me` con la sesión.
    pub async fn me_status(&self, session: &Session) -> StatusCode {
        self.send(Req::get("/api/v1/me").session(session))
            .await
            .status
    }

    /// Comprueba el formato de error común (`{"error":{code,message,request_id}}`),
    /// el estado HTTP, el mensaje en español y que no aparecen rutas del host.
    pub fn assert_error(&self, resp: &Resp, status: StatusCode, code: &str) {
        assert_eq!(resp.status, status, "cuerpo: {}", resp.text());
        let body = resp.json();
        let error = body["error"].as_object().expect("objeto error");
        assert_eq!(error.len(), 3, "solo code, message y request_id: {body}");
        assert_eq!(error["code"], code, "cuerpo: {body}");
        let message = error["message"].as_str().expect("mensaje");
        assert!(!message.is_empty());
        let lower = message.to_lowercase();
        for english in [
            "invalid",
            "not found",
            "failed",
            "unauthorized",
            "forbidden",
        ] {
            assert!(!lower.contains(english), "mensaje en español: {message}");
        }
        let request_id = error["request_id"].as_str().expect("request_id");
        assert!(!request_id.is_empty());
        let text = resp.text();
        for dir in [self.data_dir(), self.shares_dir()] {
            let dir = dir.to_string_lossy();
            assert!(!text.contains(dir.as_ref()), "ruta del host en {text}");
        }
        assert!(!text.contains("/shares") && !text.contains("/data"));
    }
}

async fn build_state(
    data: &Path,
    shares: &Path,
    env: &[(String, String)],
    clock: Clock,
    added: &[&str],
) -> AppState {
    // Ninguna prueba contacta con GitHub: aquí no escucha nadie.
    let mut vars = HashMap::from([(
        "DISCODRILO_RELEASES_URL".to_owned(),
        "http://127.0.0.1:9/".to_owned(),
    )]);
    vars.extend(env.iter().cloned());
    vars.insert(
        "DISCODRILO_DATA_DIR".to_owned(),
        path_string(data.to_path_buf()),
    );
    vars.insert(
        "DISCODRILO_SHARES_DIR".to_owned(),
        path_string(shares.to_path_buf()),
    );
    let config = Config::from_lookup(|name| vars.get(name).cloned()).expect("config válida");
    // Con muchas pruebas en paralelo (y E/S lenta en Windows o Docker) abrir y
    // migrar puede esperar más que los 30 s de producción. El error completo
    // (Debug) distingue `PoolTimedOut` de «database is locked».
    let db = Db::open_with_acquire_timeout(&config.data_dir, TEST_ACQUIRE_TIMEOUT)
        .await
        .unwrap_or_else(|error| panic!("base de datos de prueba no abierta: {error:?}"));
    let now = discodrilo::db::timestamp(clock.now());
    for name in added {
        discodrilo::db::shares::add(&db, name, &now, &now)
            .await
            .expect("añade el share");
    }
    let mut state = AppState::initialize_with_db(config, clock, db)
        .await
        .unwrap_or_else(|error| panic!("estado no inicializado: {error:?}"));
    // El ejecutable de la prueba no es el servidor: el hijo de extracción PDF es el
    // binario real (ADR 0029).
    state.pdf = std::sync::Arc::new(discodrilo::text::pdf::Extractor::new(PathBuf::from(env!(
        "CARGO_BIN_EXE_discodrilo"
    ))));
    state
}

/// Espera por conexión del pool en las pruebas (producción: 30 s).
const TEST_ACQUIRE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(120);

fn path_string(path: PathBuf) -> String {
    path.into_os_string()
        .into_string()
        .expect("ruta temporal UTF-8")
}

/// Sesión web: token de la cookie y token CSRF.
#[derive(Debug, Clone)]
pub struct Session {
    pub token: String,
    pub csrf: String,
    pub user_id: String,
}

/// Petición de prueba.
pub struct Req {
    method: Method,
    uri: String,
    headers: Vec<(String, String)>,
    body: Body,
    peer: SocketAddr,
}

impl Req {
    pub fn new(method: Method, uri: &str) -> Self {
        Self {
            method,
            uri: uri.to_owned(),
            headers: Vec::new(),
            body: Body::empty(),
            peer: SocketAddr::new(CLIENT.parse().expect("ip"), 50000),
        }
    }

    pub fn get(uri: &str) -> Self {
        Self::new(Method::GET, uri)
    }

    pub fn post(uri: &str) -> Self {
        Self::new(Method::POST, uri)
    }

    pub fn put(uri: &str) -> Self {
        Self::new(Method::PUT, uri)
    }

    pub fn patch(uri: &str) -> Self {
        Self::new(Method::PATCH, uri)
    }

    pub fn delete(uri: &str) -> Self {
        Self::new(Method::DELETE, uri)
    }

    pub fn uri(&self) -> &str {
        &self.uri
    }

    pub fn header(mut self, name: &str, value: &str) -> Self {
        self.headers.push((name.to_owned(), value.to_owned()));
        self
    }

    /// IP del socket del cliente.
    pub fn peer_ip(mut self, ip: &str) -> Self {
        self.peer = SocketAddr::new(ip.parse().expect("ip"), 50000);
        self
    }

    pub fn json(mut self, value: Value) -> Self {
        self.headers
            .push((CONTENT_TYPE.as_str().to_owned(), "application/json".into()));
        self.body = Body::from(value.to_string());
        self
    }

    /// Cuerpo arbitrario (bytes o un stream), sin `Content-Type` ni
    /// `Content-Length`.
    pub fn body(mut self, body: impl Into<Body>) -> Self {
        self.body = body.into();
        self
    }

    pub fn cookie(self, token: &str) -> Self {
        self.header(COOKIE.as_str(), &format!("discodrilo_session={token}"))
    }

    pub fn csrf(self, value: &str) -> Self {
        self.header("x-csrf-token", value)
    }

    /// Cabecera CSRF de setup y login (cualquier valor no vacío).
    pub fn pre_session_csrf(self) -> Self {
        self.csrf("1")
    }

    /// Cookie y CSRF de la sesión.
    pub fn session(self, session: &Session) -> Self {
        let csrf = session.csrf.clone();
        self.cookie(&session.token).csrf(&csrf)
    }
}

/// Respuesta de prueba con el cuerpo ya leído.
#[derive(Debug)]
pub struct Resp {
    pub status: StatusCode,
    pub headers: HeaderMap,
    pub body: Bytes,
}

impl Resp {
    pub fn text(&self) -> String {
        String::from_utf8_lossy(&self.body).into_owned()
    }

    pub fn json(&self) -> Value {
        serde_json::from_slice(&self.body)
            .unwrap_or_else(|e| panic!("JSON inválido ({e}): {}", self.text()))
    }

    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.get(name).and_then(|v| v.to_str().ok())
    }

    /// `Set-Cookie` de la sesión, si lo hay.
    pub fn session_set_cookie(&self) -> Option<&str> {
        self.headers
            .get_all(SET_COOKIE)
            .iter()
            .filter_map(|v| v.to_str().ok())
            .find(|v| v.starts_with("discodrilo_session="))
    }

    /// Valor de la cookie de sesión fijada en la respuesta.
    pub fn session_token(&self) -> Option<String> {
        let cookie = self.session_set_cookie()?;
        let value = cookie
            .strip_prefix("discodrilo_session=")?
            .split(';')
            .next()?;
        Some(value.to_owned())
    }

    /// Sesión creada por setup o login.
    pub fn session(&self) -> Session {
        let body = self.json();
        Session {
            token: self.session_token().expect("cookie de sesión"),
            csrf: body["csrf_token"].as_str().expect("csrf_token").to_owned(),
            user_id: body["id"].as_str().expect("id").to_owned(),
        }
    }

    pub fn error_code(&self) -> String {
        self.json()["error"]["code"]
            .as_str()
            .unwrap_or_default()
            .to_owned()
    }
}

// --- Lectura de archivos (fase 2) -------------------------------------------------

pub const VIEWER: &str = "vera";
pub const OUTSIDER: &str = "nadie";
pub const USER_PASSWORD: &str = "contraseña-segura";

/// Admin, `vera` con `ver` en `peliculas` y `nadie` sin acceso a ningún share.
pub struct ReadFixture {
    pub app: TestApp,
    pub admin: Session,
    pub viewer: Session,
    pub outsider: Session,
    pub peliculas: String,
    pub archivos: String,
}

impl ReadFixture {
    pub async fn new() -> Self {
        let app = TestApp::new().await;
        let admin = app.setup_admin().await;
        let ids = app.share_ids(&admin).await;
        let peliculas = ids["peliculas"].clone();
        let archivos = ids["archivos"].clone();
        app.create_user(
            &admin,
            VIEWER,
            USER_PASSWORD,
            "user",
            json!([{ "share_id": peliculas, "level": "view" }]),
        )
        .await;
        app.create_user(&admin, OUTSIDER, USER_PASSWORD, "user", json!([]))
            .await;
        let viewer = app.login_ok(VIEWER, USER_PASSWORD).await;
        let outsider = app.login_ok(OUTSIDER, USER_PASSWORD).await;
        Self {
            app,
            admin,
            viewer,
            outsider,
            peliculas,
            archivos,
        }
    }

    /// Escribe un archivo (creando carpetas) dentro de un share.
    pub fn put(&self, share: &str, rel: &str, bytes: &[u8]) -> PathBuf {
        let path = self.app.shares_dir().join(share).join(rel);
        std::fs::create_dir_all(path.parent().expect("padre")).expect("carpetas");
        std::fs::write(&path, bytes).expect("archivo");
        path
    }

    pub fn mkdir(&self, share: &str, rel: &str) -> PathBuf {
        let path = self.app.shares_dir().join(share).join(rel);
        std::fs::create_dir_all(&path).expect("carpeta");
        path
    }

    /// URL de un endpoint de `peliculas` con `path` ya codificado.
    pub fn url(&self, endpoint: &str, path: &str) -> String {
        share_url(&self.peliculas, endpoint, path)
    }
}

/// `/api/v1/shares/{id}/{endpoint}?path=<codificado>`.
pub fn share_url(share_id: &str, endpoint: &str, path: &str) -> String {
    format!("/api/v1/shares/{share_id}/{endpoint}?path={}", encode(path))
}

/// Codifica un valor de consulta (todo salvo los caracteres no reservados).
pub fn encode(value: &str) -> String {
    let mut out = String::new();
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.~".contains(&byte) {
            out.push(char::from(byte));
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

// --- Gestión y papelera (fase 3) --------------------------------------------------

pub const EDITOR: &str = "edu";
pub const EDITOR2: &str = "eva";

/// [`ReadFixture`] más `edu` y `eva`, ambos con `editar` en `peliculas`.
pub struct EditFixture {
    pub app: TestApp,
    pub admin: Session,
    pub editor: Session,
    pub editor2: Session,
    pub viewer: Session,
    pub outsider: Session,
    pub peliculas: String,
    pub archivos: String,
}

impl EditFixture {
    pub async fn new() -> Self {
        let ReadFixture {
            app,
            admin,
            viewer,
            outsider,
            peliculas,
            archivos,
        } = ReadFixture::new().await;
        for name in [EDITOR, EDITOR2] {
            app.create_user(
                &admin,
                name,
                USER_PASSWORD,
                "user",
                json!([{ "share_id": peliculas, "level": "edit" }]),
            )
            .await;
        }
        let editor = app.login_ok(EDITOR, USER_PASSWORD).await;
        let editor2 = app.login_ok(EDITOR2, USER_PASSWORD).await;
        Self {
            app,
            admin,
            editor,
            editor2,
            viewer,
            outsider,
            peliculas,
            archivos,
        }
    }

    /// Ruta en disco dentro de `peliculas`.
    pub fn disk(&self, rel: &str) -> PathBuf {
        self.app.shares_dir().join("peliculas").join(rel)
    }

    /// Escribe un archivo (creando carpetas) dentro de `peliculas`.
    pub fn put(&self, rel: &str, bytes: &[u8]) -> PathBuf {
        let path = self.disk(rel);
        std::fs::create_dir_all(path.parent().expect("padre")).expect("carpetas");
        std::fs::write(&path, bytes).expect("archivo");
        path
    }

    pub fn mkdir(&self, rel: &str) -> PathBuf {
        let path = self.disk(rel);
        std::fs::create_dir_all(&path).expect("carpeta");
        path
    }

    pub fn read(&self, rel: &str) -> Vec<u8> {
        std::fs::read(self.disk(rel)).unwrap_or_else(|e| panic!("{rel}: {e}"))
    }

    /// `/api/v1/shares/{peliculas}/{endpoint}`.
    pub fn url(&self, endpoint: &str) -> String {
        format!("/api/v1/shares/{}/{endpoint}", self.peliculas)
    }

    /// `POST` JSON a un endpoint de `peliculas`.
    pub async fn post(&self, session: &Session, endpoint: &str, body: Value) -> Resp {
        self.app
            .send(Req::post(&self.url(endpoint)).session(session).json(body))
            .await
    }

    /// Envía `paths` a la papelera y devuelve los ids de las entradas.
    pub async fn trash(&self, session: &Session, paths: &[&str]) -> Vec<String> {
        let resp = self.post(session, "trash", json!({ "paths": paths })).await;
        assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
        resp.json()["results"]
            .as_array()
            .expect("results")
            .iter()
            .map(|r| {
                assert_eq!(r["ok"], true, "{r}");
                r["entry_id"].as_str().expect("entry_id").to_owned()
            })
            .collect()
    }

    /// Entradas de la papelera de `peliculas` vistas por `session`.
    pub async fn trash_entries(&self, session: &Session) -> Vec<Value> {
        let resp = self
            .app
            .send(Req::get(&self.url("trash")).session(session))
            .await;
        assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
        resp.json()["entries"].as_array().expect("entries").clone()
    }

    /// Nombres presentes en `peliculas/.discodrilo/trash`.
    pub fn trash_dir_names(&self) -> Vec<String> {
        match std::fs::read_dir(self.disk(".discodrilo/trash")) {
            Ok(items) => items
                .map(|i| {
                    i.expect("entrada")
                        .file_name()
                        .into_string()
                        .expect("utf-8")
                })
                .collect(),
            Err(_) => Vec::new(),
        }
    }
}
