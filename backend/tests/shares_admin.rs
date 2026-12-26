//! 1.2.0: carpetas y discos (RF-13, ADR 0034): qué se comparte lo elige el admin sin
//! reiniciar; anidamiento, nombres repetidos, rutas manipuladas, autorización, y qué se
//! conserva al quitar una carpeta y volver a añadirla. El caso de MCP está en `mcp.rs`.

mod common;

use std::path::Path;

use axum::body::{Body, Bytes};
use axum::http::StatusCode;
use base64::Engine;
use common::{encode, share_url, EditFixture, Req, Resp, Session, TestApp, T0, USER_PASSWORD};
use discodrilo::{db, maintenance};
use serde_json::{json, Value};
use time::Duration;

const SHARES: &str = "/api/v1/admin/shares";
const DISKS: &str = "/api/v1/admin/disks";
const DISK: &str = "Disco E";

/// Crea las carpetas de [`DISK`]: visibles, una oculta y una del sistema de Windows.
fn create_disk(shares: &Path) {
    let disk = shares.join(DISK);
    for path in [
        "Foto",
        "Fotos/2024/Verano",
        "Música",
        ".oculta",
        "$RECYCLE.BIN",
    ] {
        std::fs::create_dir_all(disk.join(path)).expect("carpeta");
    }
    std::fs::write(disk.join("suelto.txt"), b"x").expect("archivo");
}

/// Los shares por defecto añadidos y [`DISK`] montado sin añadir.
async fn setup() -> (TestApp, Session) {
    let app = TestApp::new().await.restart_with(create_disk).await;
    let admin = app.setup_admin().await;
    (app, admin)
}

fn id_of(resp: &Resp) -> String {
    assert_eq!(resp.status, StatusCode::CREATED, "{}", resp.text());
    resp.json()["id"].as_str().expect("id").to_owned()
}

async fn add(app: &TestApp, admin: &Session, mount: &str, path: &str) -> String {
    id_of(&app.add_share(admin, mount, path).await)
}

async fn remove(app: &TestApp, admin: &Session, id: &str) {
    let resp = app.remove_share(admin, id).await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT, "{}", resp.text());
    assert!(resp.body.is_empty());
}

async fn get(app: &TestApp, session: &Session, uri: &str) -> Resp {
    app.send(Req::get(uri).session(session)).await
}

async fn get_ok(app: &TestApp, session: &Session, uri: &str) -> Value {
    let resp = get(app, session, uri).await;
    assert_eq!(resp.status, StatusCode::OK, "{uri}: {}", resp.text());
    resp.json()
}

fn folders_url(mount: &str, path: &str) -> String {
    format!(
        "/api/v1/admin/folders?mount={}&path={}",
        encode(mount),
        encode(path)
    )
}

/// El campo `field` de cada elemento de `body[list]`.
fn column(body: &Value, list: &str, field: &str) -> Vec<String> {
    body[list]
        .as_array()
        .expect("lista")
        .iter()
        .map(|item| item[field].as_str().expect("texto").to_owned())
        .collect()
}

/// Nombres de las carpetas añadidas, en orden.
async fn names(app: &TestApp, admin: &Session) -> Vec<String> {
    column(&get_ok(app, admin, SHARES).await, "shares", "name")
}

/// Estado de una carpeta y los de sus subcarpetas, como «nombre: estado».
async fn statuses(app: &TestApp, admin: &Session, path: &str) -> (String, Vec<String>) {
    let body = get_ok(app, admin, &folders_url(DISK, path)).await;
    let folders = column(&body, "folders", "name")
        .into_iter()
        .zip(column(&body, "folders", "status"))
        .map(|(name, status)| format!("{name}: {status}"))
        .collect();
    (body["status"].as_str().expect("status").to_owned(), folders)
}

/// `added` de [`DISK`] en `GET /admin/disks`.
async fn disk_use(app: &TestApp, admin: &Session) -> String {
    let body = get_ok(app, admin, DISKS).await;
    let mounts = column(&body, "disks", "mount");
    let i = mounts.iter().position(|m| m == DISK).expect("disco");
    column(&body, "disks", "added").swap_remove(i)
}

fn message(resp: &Resp) -> String {
    resp.json()["error"]["message"]
        .as_str()
        .expect("mensaje")
        .to_owned()
}

// --- Actualización desde la 1.1.2 -------------------------------------------------

/// Una base de datos de la 1.1.2 conserva todo lo que compartía, también lo que no
/// está montado ahora. La 1.1.2 ya no puede abrirla.
#[tokio::test]
async fn upgrading_keeps_every_share_added() {
    let data = tempfile::tempdir().expect("directorio de datos");
    let options = sqlx::sqlite::SqliteConnectOptions::new()
        .filename(data.path().join(db::DATABASE_FILE))
        .create_if_missing(true)
        .foreign_keys(true);
    let mut old = sqlx::migrate!("./migrations");
    old.migrations = old
        .migrations
        .iter()
        .filter(|migration| migration.version <= 4)
        .cloned()
        .collect();
    assert_eq!(old.migrations.len(), 4);
    let pool = sqlx::SqlitePool::connect_with(options.clone())
        .await
        .expect("abre");
    old.run(&pool).await.expect("esquema de la 1.1.2");
    let (token, csrf) = ("token-del-admin", "csrf-del-admin");
    let session = format!(
        "INSERT INTO sessions (id_hash, user_id, csrf_token, created_at, expires_at) VALUES
           ('{}', 'u-admin', '{csrf}', '{}', '2027-01-01T00:00:00.000Z')",
        discodrilo::auth::secrets::sha256_hex(token),
        db::timestamp(T0),
    );
    for sql in [
        "INSERT INTO users
           (id, username, username_key, password_hash, role, created_at, updated_at) VALUES
           ('u-admin', 'admin', 'admin', 'x', 'admin',
            '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
           ('u-ana', 'ana', 'ana', 'x', 'user',
            '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')",
        "INSERT INTO shares (id, name, first_seen_at, last_seen_at) VALUES
           ('s-peliculas', 'peliculas', '2026-12-01T00:00:00.000Z', '2026-12-05T00:00:00.000Z'),
           ('s-usb', 'usb', '2026-12-01T00:00:00.000Z', '2026-12-02T00:00:00.000Z')",
        "INSERT INTO permissions (user_id, share_id, level) VALUES
           ('u-ana', 's-peliculas', 'view'), ('u-ana', 's-usb', 'edit')",
        &session,
    ] {
        sqlx::query(sql)
            .execute(&pool)
            .await
            .unwrap_or_else(|error| panic!("{error}: {sql}"));
    }
    pool.close().await;

    // «archivos» está montada, pero la 1.1.2 no llegó a verla.
    let app = TestApp::with_data(data).await;
    let admin = Session {
        token: token.to_owned(),
        csrf: csrf.to_owned(),
        user_id: "u-admin".to_owned(),
    };
    assert_eq!(
        get_ok(&app, &admin, SHARES).await["shares"],
        json!([
            {
                "id": "s-peliculas", "name": "peliculas", "mount": "peliculas", "path": "",
                "available": true, "read_only": false,
                "last_seen_at": "2026-12-06T12:00:00.000Z",
            },
            {
                "id": "s-usb", "name": "usb", "mount": "usb", "path": "",
                "available": false, "read_only": false,
                "last_seen_at": "2026-12-02T00:00:00.000Z",
            },
        ])
    );
    let user = get_ok(&app, &admin, "/api/v1/admin/users/u-ana").await;
    let mut levels: Vec<(String, String)> = column(&user, "permissions", "share_id")
        .into_iter()
        .zip(column(&user, "permissions", "level"))
        .collect();
    levels.sort();
    let expected = [("s-peliculas", "view"), ("s-usb", "edit")];
    assert_eq!(
        levels,
        expected.map(|(id, level)| (id.to_owned(), level.to_owned()))
    );

    let pool =
        sqlx::SqlitePool::connect_with(options.filename(app.data_dir().join(db::DATABASE_FILE)))
            .await
            .expect("abre");
    let wrong = sqlx::query("UPDATE shares SET added = 2")
        .execute(&pool)
        .await;
    assert!(wrong.is_err(), "`added` solo admite 0 y 1");
    // Volver a la 1.1.2 exige la copia de `/data`.
    assert!(matches!(
        old.run(&pool).await,
        Err(sqlx::migrate::MigrateError::VersionMissing(5))
    ));
}

/// Una instalación nueva no comparte nada hasta que el admin elige.
#[tokio::test]
async fn a_new_installation_shares_nothing() {
    let app = TestApp::with_data(tempfile::tempdir().expect("datos")).await;
    let admin = app.setup_admin().await;
    let app = app.restart().await;
    assert_eq!(
        get_ok(&app, &admin, SHARES).await,
        json!({ "shares": [] }),
        "reiniciar no añade"
    );
    let shares = get_ok(&app, &admin, "/api/v1/shares").await;
    assert_eq!(shares["shares"], json!([]));
    let disks = get_ok(&app, &admin, DISKS).await;
    assert_eq!(column(&disks, "disks", "mount"), ["archivos", "peliculas"]);
    assert_eq!(column(&disks, "disks", "added"), ["none", "none"]);
}

// --- Añadir -----------------------------------------------------------------------

#[tokio::test]
async fn a_new_mount_is_shared_only_once_added() {
    let (app, admin) = setup().await;
    assert_eq!(names(&app, &admin).await, ["archivos", "peliculas"]);
    assert_eq!(disk_use(&app, &admin).await, "none");

    let resp = app.add_share(&admin, DISK, "").await;
    let id = id_of(&resp);
    assert_eq!(
        resp.json(),
        json!({
            "id": id, "name": DISK, "mount": DISK, "path": "",
            "available": true, "read_only": false,
            "last_seen_at": "2026-12-06T12:00:00.000Z",
        })
    );
    // Sin reiniciar: ya se navega, y nadie más tiene acceso.
    let listing = get_ok(&app, &admin, &share_url(&id, "entries", "")).await;
    assert_eq!(
        column(&listing, "entries", "name"),
        ["Foto", "Fotos", "Música", "suelto.txt"]
    );
    app.create_user(&admin, "ana", USER_PASSWORD, "user", json!([]))
        .await;
    let ana = app.login_ok("ana", USER_PASSWORD).await;
    let shares = get_ok(&app, &ana, "/api/v1/shares").await;
    assert_eq!(shares["shares"], json!([]));
    let resp = get(&app, &ana, &share_url(&id, "entries", "")).await;
    app.assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");

    let app = app.restart().await;
    assert_eq!(names(&app, &admin).await, ["archivos", DISK, "peliculas"]);
}

#[tokio::test]
async fn a_folder_is_its_own_root() {
    let (app, admin) = setup().await;
    let id = add(&app, &admin, DISK, "Fotos/2024").await;
    let listing = get_ok(&app, &admin, &share_url(&id, "entries", "")).await;
    assert_eq!(column(&listing, "entries", "name"), ["Verano"]);
    let resp = get(&app, &admin, &share_url(&id, "entries", "../../Música")).await;
    app.assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
    let resp = get(&app, &admin, &share_url(&id, "entries", "Fotos")).await;
    app.assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
    // Quien no es admin ve el nombre, no de qué disco ni de qué ruta sale.
    let permissions = json!([{ "share_id": id, "level": "view" }]);
    app.create_user(&admin, "ana", USER_PASSWORD, "user", permissions)
        .await;
    let ana = app.login_ok("ana", USER_PASSWORD).await;
    let text = get(&app, &ana, "/api/v1/shares").await.text();
    assert!(text.contains(r#""name":"2024""#), "{text}");
    assert!(!text.contains(DISK) && !text.contains("Fotos"), "{text}");

    let app = app.restart().await;
    let listing = get_ok(&app, &ana, &share_url(&id, "entries", "")).await;
    assert_eq!(column(&listing, "entries", "name"), ["Verano"]);
}

#[tokio::test]
async fn repeated_names_say_their_disk() {
    let app = TestApp::new()
        .await
        .restart_with(|shares| {
            create_disk(shares);
            std::fs::create_dir(shares.join("fotos")).expect("montaje");
            std::fs::create_dir(shares.join(DISK).join("Música/Fotos")).expect("carpeta");
        })
        .await;
    let admin = app.setup_admin().await;
    let folder = add(&app, &admin, DISK, "Fotos").await;
    assert_eq!(
        names(&app, &admin).await,
        ["archivos", "Fotos", "peliculas"]
    );
    // El montaje conserva su nombre; el de la carpeta dice su disco.
    let mount = add(&app, &admin, "fotos", "").await;
    assert_eq!(
        names(&app, &admin).await,
        ["archivos", "fotos", "Fotos (Disco E)", "peliculas"]
    );
    // Dos iguales en el mismo disco se numeran.
    let other = add(&app, &admin, DISK, "Música/Fotos").await;
    let app = app.restart().await;
    let ids = app.share_ids(&admin).await;
    assert_eq!(ids["fotos"], mount);
    assert_eq!(ids["Fotos (Disco E)"], folder);
    assert_eq!(ids["Fotos (Disco E) 2"], other);
    // Sin las otras, vuelve a su nombre.
    remove(&app, &admin, &mount).await;
    remove(&app, &admin, &other).await;
    assert_eq!(app.share_ids(&admin).await["Fotos"], folder);
}

/// Comprueba el 409 al añadir una carpeta de [`DISK`] y su mensaje.
async fn assert_refused(app: &TestApp, admin: &Session, path: &str, expected: &str) {
    let resp = app.add_share(admin, DISK, path).await;
    app.assert_error(&resp, StatusCode::CONFLICT, "CONFLICT");
    assert_eq!(message(&resp), expected, "«{path}»");
}

#[tokio::test]
async fn a_folder_cannot_be_inside_another_added_one() {
    const ALREADY: &str = "Esta carpeta ya está añadida.";
    const INSIDE: &str = "Esta carpeta está dentro de otra ya añadida.";
    const CONTAINS: &str = "Esta carpeta contiene otra ya añadida. Quita esa primero.";
    let (app, admin) = setup().await;

    let fotos = add(&app, &admin, DISK, "Fotos").await;
    for (path, expected) in [
        ("Fotos", ALREADY),
        ("Fotos/2024", INSIDE),
        ("Fotos/2024/Verano", INSIDE),
        ("", CONTAINS),
    ] {
        assert_refused(&app, &admin, path, expected).await;
    }
    // Se comparan nombres enteros: «Foto» no contiene «Fotos».
    let foto = add(&app, &admin, DISK, "Foto").await;
    remove(&app, &admin, &fotos).await;
    remove(&app, &admin, &foto).await;

    let deep = add(&app, &admin, DISK, "Fotos/2024/Verano").await;
    for path in ["Fotos/2024", "Fotos", ""] {
        assert_refused(&app, &admin, path, CONTAINS).await;
    }
    remove(&app, &admin, &deep).await;

    // Las quitadas no estorban.
    add(&app, &admin, DISK, "").await;
    assert_refused(&app, &admin, "", ALREADY).await;
    assert_refused(&app, &admin, "Fotos", INSIDE).await;
}

/// Dos peticiones a la vez: una añade y la otra recibe un conflicto.
#[tokio::test]
async fn simultaneous_additions_do_not_overlap() {
    let (app, admin) = setup().await;
    for (first, second) in [
        ("Fotos", "Fotos"),
        ("Fotos", "Fotos/2024"),
        ("Fotos/2024", "Fotos"),
        ("", "Música"),
    ] {
        let (a, b) = tokio::join!(
            app.add_share(&admin, DISK, first),
            app.add_share(&admin, DISK, second)
        );
        let (added, refused) = if a.status == StatusCode::CREATED {
            (a, b)
        } else {
            (b, a)
        };
        app.assert_error(&refused, StatusCode::CONFLICT, "CONFLICT");
        remove(&app, &admin, &id_of(&added)).await;
    }
    assert_eq!(names(&app, &admin).await, ["archivos", "peliculas"]);
}

#[tokio::test]
async fn invalid_folders_are_rejected() {
    let (app, admin) = setup().await;
    let not_found = (StatusCode::NOT_FOUND, "NOT_FOUND");
    let invalid = (StatusCode::BAD_REQUEST, "INVALID_INPUT");
    for (mount, path, (status, code)) in [
        (DISK, "..", invalid),
        (DISK, "Fotos/../../peliculas", invalid),
        (DISK, "/Fotos", invalid),
        (DISK, ".oculta", not_found),
        (DISK, "$RECYCLE.BIN", not_found),
        (DISK, "$recycle.bin", not_found),
        (DISK, "nada", not_found),
        (DISK, "suelto.txt", not_found),
        // El nombre tiene que ser el del disco, también en Windows.
        (DISK, "fotos", not_found),
        (DISK, "Fotos/2024/verano", not_found),
        ("disco e", "", not_found),
        ("Disco Z", "", not_found),
        ("", "", not_found),
        ("..", "", not_found),
        (".oculto", "", not_found),
        ("Disco E/Fotos", "", not_found),
    ] {
        for resp in [
            app.add_share(&admin, mount, path).await,
            get(&app, &admin, &folders_url(mount, path)).await,
        ] {
            assert_eq!(resp.status, status, "«{mount}» «{path}»");
            app.assert_error(&resp, status, code);
        }
    }
    for body in [
        json!({}),
        json!({ "mount": DISK }),
        json!({ "path": "Fotos" }),
        json!({ "mount": DISK, "path": "Fotos", "name": "otra" }),
        json!({ "mount": 3, "path": "" }),
    ] {
        let resp = app.send(Req::post(SHARES).session(&admin).json(body)).await;
        app.assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
    }
    let resp = get(&app, &admin, "/api/v1/admin/folders").await;
    app.assert_error(&resp, StatusCode::BAD_REQUEST, "INVALID_INPUT");
    let resp = app.remove_share(&admin, "no-existe").await;
    app.assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
    assert_eq!(names(&app, &admin).await, ["archivos", "peliculas"]);
}

#[cfg(unix)]
#[tokio::test]
async fn symlinks_and_unreadable_folders_cannot_be_added() {
    use std::os::unix::fs::{symlink, PermissionsExt};

    let (app, admin) = setup().await;
    let disk = app.shares_dir().join(DISK);
    symlink("Fotos", disk.join("dentro")).expect("symlink");
    symlink(app.data_dir(), disk.join("fuera")).expect("symlink");
    for path in ["dentro", "dentro/2024", "fuera"] {
        for resp in [
            app.add_share(&admin, DISK, path).await,
            get(&app, &admin, &folders_url(DISK, path)).await,
        ] {
            app.assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
        }
    }
    let (_, folders) = statuses(&app, &admin, "").await;
    assert_eq!(folders.len(), 3, "sin los enlaces: {folders:?}");

    let locked = disk.join("Música");
    let chmod = |mode| {
        std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(mode)).expect("chmod");
    };
    chmod(0o000);
    // root lo lee todo.
    if std::fs::read_dir(&locked).is_err() {
        let (_, folders) = statuses(&app, &admin, "").await;
        assert_eq!(folders[2], "Música: unreadable");
        for resp in [
            app.add_share(&admin, DISK, "Música").await,
            get(&app, &admin, &folders_url(DISK, "Música")).await,
        ] {
            app.assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");
        }
    }
    chmod(0o755);
    assert_eq!(names(&app, &admin).await, ["archivos", "peliculas"]);
}

// --- Autorización -----------------------------------------------------------------

#[tokio::test]
async fn only_an_admin_with_csrf_manages_folders() {
    let fx = EditFixture::new().await;
    let app = &fx.app;
    let delete = format!("{SHARES}/{}", fx.archivos);
    let folders = folders_url("peliculas", "");
    let writes = || {
        [
            Req::post(SHARES).json(json!({ "mount": "archivos", "path": "" })),
            Req::delete(&delete),
        ]
    };
    let requests = || {
        [Req::get(DISKS), Req::get(&folders)]
            .into_iter()
            .chain(writes())
    };
    for req in requests() {
        let resp = app.send(req).await;
        app.assert_error(&resp, StatusCode::UNAUTHORIZED, "UNAUTHENTICATED");
    }
    // Ni siquiera con `editar` en la carpeta.
    for session in [&fx.editor, &fx.viewer, &fx.outsider] {
        for req in requests() {
            let resp = app.send(req.session(session)).await;
            app.assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");
        }
    }
    // Quien no es admin tampoco averigua qué existe.
    for resp in [
        app.add_share(&fx.editor, "Disco Z", "").await,
        app.remove_share(&fx.editor, "no-existe").await,
        get(app, &fx.editor, &folders_url("Disco Z", "")).await,
    ] {
        app.assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");
    }
    for req in writes() {
        let resp = app.send(req.cookie(&fx.admin.token)).await;
        app.assert_error(&resp, StatusCode::FORBIDDEN, "FORBIDDEN");
    }
    assert_eq!(names(app, &fx.admin).await, ["archivos", "peliculas"]);
}

// --- Discos y selector ------------------------------------------------------------

#[tokio::test]
async fn the_picker_says_what_can_be_added() {
    let (app, admin) = setup().await;
    assert_eq!(
        get_ok(&app, &admin, &folders_url(DISK, "Fotos")).await,
        json!({
            "mount": DISK, "path": "Fotos", "status": "available", "truncated": false,
            "folders": [{ "name": "2024", "path": "Fotos/2024", "status": "available" }],
        })
    );
    // Sin `path`, la raíz del disco.
    let root = format!("/api/v1/admin/folders?mount={}", encode(DISK));
    assert_eq!(
        get_ok(&app, &admin, &root).await,
        get_ok(&app, &admin, &folders_url(DISK, "")).await
    );
    // Solo carpetas visibles.
    let expected = |status: &str, foto: &str, fotos: &str, musica: &str| {
        (
            status.to_owned(),
            vec![
                format!("Foto: {foto}"),
                format!("Fotos: {fotos}"),
                format!("Música: {musica}"),
            ],
        )
    };
    assert_eq!(
        statuses(&app, &admin, "").await,
        expected("available", "available", "available", "available")
    );

    let deep = add(&app, &admin, DISK, "Fotos/2024").await;
    assert_eq!(disk_use(&app, &admin).await, "folders");
    assert_eq!(
        statuses(&app, &admin, "").await,
        expected("contains_added", "available", "contains_added", "available")
    );
    assert_eq!(
        statuses(&app, &admin, "Fotos").await,
        ("contains_added".to_owned(), vec!["2024: added".to_owned()])
    );
    assert_eq!(
        statuses(&app, &admin, "Fotos/2024").await,
        ("added".to_owned(), vec!["Verano: inside_added".to_owned()])
    );
    remove(&app, &admin, &deep).await;
    assert_eq!(disk_use(&app, &admin).await, "none");

    add(&app, &admin, DISK, "").await;
    assert_eq!(disk_use(&app, &admin).await, "whole");
    assert_eq!(
        statuses(&app, &admin, "").await,
        expected("added", "inside_added", "inside_added", "inside_added")
    );
}

#[tokio::test]
async fn disks_report_their_space() {
    let (app, admin) = setup().await;
    let body = get_ok(&app, &admin, DISKS).await;
    assert_eq!(
        column(&body, "disks", "mount"),
        ["archivos", DISK, "peliculas"]
    );
    for disk in body["disks"].as_array().expect("disks") {
        assert_eq!(disk["read_only"], false);
        let bytes = ["total_bytes", "used_bytes", "free_bytes"].map(|name| disk[name].as_u64());
        // Donde el sistema no lo informa van los tres a `null`.
        if cfg!(unix) || bytes != [None; 3] {
            let [total, used, free] = bytes.map(|value| value.expect("bytes"));
            assert!(total > 0 && used + free <= total, "{disk}");
        }
    }
}

/// Más de 1000 subcarpetas: se muestran las primeras y se avisa.
#[tokio::test]
async fn the_picker_truncates_long_listings() {
    let app = TestApp::new()
        .await
        .restart_with(|shares| {
            for i in 0..=1000 {
                std::fs::create_dir(shares.join(format!("archivos/{i:04}"))).expect("carpeta");
            }
        })
        .await;
    let admin = app.setup_admin().await;
    let body = get_ok(&app, &admin, &folders_url("archivos", "")).await;
    assert_eq!(body["truncated"], true);
    let names = column(&body, "folders", "name");
    assert_eq!(names.len(), 1000);
    assert_eq!(names[999], "0999");
}

// --- Quitar -----------------------------------------------------------------------

/// Creación tus, sin la sesión.
fn upload_req(share: &str, path: &str, length: usize) -> Req {
    let b64 = |value: &str| base64::engine::general_purpose::STANDARD.encode(value);
    let metadata = format!(
        "share_id {},path {},policy {}",
        b64(share),
        b64(path),
        b64("fail")
    );
    Req::post("/api/v1/uploads")
        .header("tus-resumable", "1.0.0")
        .header("upload-length", &length.to_string())
        .header("upload-metadata", &metadata)
}

/// Empieza una subida de `edu` y devuelve su URL.
async fn start_upload(fx: &EditFixture, path: &str, length: usize) -> String {
    let req = upload_req(&fx.peliculas, path, length).session(&fx.editor);
    let resp = fx.app.send(req).await;
    assert_eq!(resp.status, StatusCode::CREATED, "{}", resp.text());
    resp.header("location").expect("Location").to_owned()
}

async fn send_bytes(fx: &EditFixture, url: &str, offset: usize, body: impl Into<Body>) -> Resp {
    let req = Req::patch(url)
        .session(&fx.editor)
        .header("tus-resumable", "1.0.0")
        .header("content-type", "application/offset+octet-stream")
        .header("upload-offset", &offset.to_string())
        .body(body);
    fx.app.send(req).await
}

fn staging_count(fx: &EditFixture) -> usize {
    std::fs::read_dir(fx.disk(".discodrilo/uploads"))
        .expect("staging")
        .count()
}

#[tokio::test]
async fn a_removed_folder_does_not_exist_for_anyone() {
    let fx = EditFixture::new().await;
    fx.put("docs/a.txt", b"hola");
    fx.put("borrado.txt", b"x");
    let entry = fx.trash(&fx.editor, &["borrado.txt"]).await.remove(0);
    remove(&fx.app, &fx.admin, &fx.peliculas).await;

    for session in [&fx.admin, &fx.editor, &fx.viewer, &fx.outsider] {
        for req in [
            Req::get(&share_url(&fx.peliculas, "entries", "")),
            Req::get(&share_url(&fx.peliculas, "info", "docs/a.txt")),
            Req::get(&share_url(&fx.peliculas, "download", "docs/a.txt")),
            Req::get(&share_url(&fx.peliculas, "preview", "docs/a.txt")),
            Req::get(&format!("{}?q=a", fx.url("search"))),
            Req::get(&fx.url("trash")),
            Req::post(&fx.url("archive")).json(json!({ "paths": ["docs"] })),
            Req::post(&fx.url("folders")).json(json!({ "path": "", "name": "nueva" })),
            Req::post(&fx.url("rename")).json(json!({ "path": "docs", "new_name": "b" })),
            Req::post(&fx.url("move")).json(json!({ "paths": ["docs/a.txt"], "destination": "" })),
            Req::post(&fx.url("trash")).json(json!({ "paths": ["docs"] })),
            Req::post(&fx.url("purge")).json(json!({ "paths": ["docs"] })),
            Req::post(&fx.url(&format!("trash/{entry}/restore"))),
            Req::post(&fx.url("upload-plan"))
                .json(json!({ "files": [{ "path": "b.txt", "size": 1 }] })),
            upload_req(&fx.peliculas, "b.txt", 1),
        ] {
            let uri = req.uri().to_owned();
            let resp = fx.app.send(req.session(session)).await;
            assert_eq!(resp.status, StatusCode::NOT_FOUND, "{uri}: {}", resp.text());
            fx.app
                .assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
        }
        let trash = get_ok(&fx.app, session, "/api/v1/trash").await;
        assert_eq!(trash["entries"], json!([]));
        let shares = get_ok(&fx.app, session, "/api/v1/shares").await;
        assert!(!column(&shares, "shares", "id").contains(&fx.peliculas));
    }
    assert_eq!(names(&fx.app, &fx.admin).await, ["archivos"]);
    let resp = fx.app.remove_share(&fx.admin, &fx.peliculas).await;
    fx.app
        .assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");

    // En el disco no cambia nada, y sigue quitada tras reiniciar.
    assert_eq!(fx.read("docs/a.txt"), b"hola");
    assert_eq!(fx.trash_dir_names().len(), 1);
    let app = fx.app.restart().await;
    assert_eq!(names(&app, &fx.admin).await, ["archivos"]);
}

/// Lo que empezó antes no sigue después de quitar la carpeta, pero quien subía puede
/// cancelar sin dejar restos.
#[tokio::test]
async fn work_in_progress_stops_when_the_folder_is_removed() {
    let fx = EditFixture::new().await;
    fx.put("docs/a.txt", b"hola");
    let cancelled = start_upload(&fx, "a.bin", 4).await;
    let resumed = start_upload(&fx, "b.bin", 4).await;
    for url in [&cancelled, &resumed] {
        let resp = send_bytes(&fx, url, 0, "ab").await;
        assert_eq!(resp.status, StatusCode::NO_CONTENT, "{}", resp.text());
    }
    let resp = fx
        .post(&fx.viewer, "archive", json!({ "paths": ["docs"] }))
        .await;
    assert_eq!(resp.status, StatusCode::CREATED, "{}", resp.text());
    let archive = resp.json()["archive_id"].as_str().expect("id").to_owned();

    remove(&fx.app, &fx.admin, &fx.peliculas).await;

    for resp in [
        send_bytes(&fx, &resumed, 2, "cd").await,
        get(&fx.app, &fx.viewer, &fx.url(&format!("archive/{archive}"))).await,
    ] {
        fx.app
            .assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
    }
    assert!(!fx.disk("b.bin").exists());

    assert_eq!(staging_count(&fx), 2);
    let cancel = Req::delete(&cancelled)
        .session(&fx.editor)
        .header("tus-resumable", "1.0.0");
    let resp = fx.app.send(cancel).await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT, "{}", resp.text());
    assert_eq!(staging_count(&fx), 1);

    // Al volver a añadirla, la otra sigue por donde iba.
    add(&fx.app, &fx.admin, "peliculas", "").await;
    let resp = send_bytes(&fx, &resumed, 2, "cd").await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT, "{}", resp.text());
    assert_eq!(fx.read("b.bin"), b"abcd");
}

/// Quitarla durante el último `PATCH` impide publicar el archivo.
#[tokio::test]
async fn removing_during_the_last_patch_prevents_publishing() {
    let fx = EditFixture::new().await;
    let url = start_upload(&fx, "a.bin", 6).await;
    let (tx, rx) = tokio::sync::mpsc::channel::<Result<Bytes, std::io::Error>>(4);
    let body = Body::from_stream(futures_util::stream::unfold(rx, |mut rx| async move {
        rx.recv().await.map(|item| (item, rx))
    }));
    let removed = async {
        tx.send(Ok(Bytes::from_static(b"abc")))
            .await
            .expect("envía");
        // Cuando el servidor lee el primer trozo, ya autorizó la petición.
        while tx.capacity() < tx.max_capacity() {
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        }
        remove(&fx.app, &fx.admin, &fx.peliculas).await;
        tx.send(Ok(Bytes::from_static(b"def")))
            .await
            .expect("envía");
        drop(tx);
    };
    let (last, ()) = tokio::join!(send_bytes(&fx, &url, 0, body), removed);
    fx.app
        .assert_error(&last, StatusCode::NOT_FOUND, "NOT_FOUND");
    assert!(!fx.disk("a.bin").exists());
}

// --- Volver a añadir --------------------------------------------------------------

/// Permisos de `edu` que ve el admin.
async fn editor_permissions(fx: &EditFixture) -> Value {
    let url = format!("/api/v1/admin/users/{}", fx.editor.user_id);
    get_ok(&fx.app, &fx.admin, &url).await["permissions"].clone()
}

async fn save_editor_permissions(fx: &EditFixture, permissions: Value) {
    let url = format!("/api/v1/admin/users/{}/permissions", fx.editor.user_id);
    let req = Req::put(&url)
        .session(&fx.admin)
        .json(json!({ "permissions": permissions }));
    let resp = fx.app.send(req).await;
    assert_eq!(resp.status, StatusCode::NO_CONTENT, "{}", resp.text());
}

#[tokio::test]
async fn saving_permissions_keeps_those_of_removed_folders() {
    let fx = EditFixture::new().await;
    let on_peliculas = |level: &str| json!([{ "share_id": fx.peliculas, "level": level }]);

    remove(&fx.app, &fx.admin, &fx.peliculas).await;
    assert_eq!(editor_permissions(&fx).await, json!([]));
    let on_archivos = json!([{ "share_id": fx.archivos, "level": "view" }]);
    save_editor_permissions(&fx, on_archivos.clone()).await;
    assert_eq!(editor_permissions(&fx).await, on_archivos);
    save_editor_permissions(&fx, json!([])).await;
    let id = add(&fx.app, &fx.admin, "peliculas", "").await;
    assert_eq!(id, fx.peliculas, "recupera su id");
    assert_eq!(editor_permissions(&fx).await, on_peliculas("edit"));

    // Un formulario abierto desde antes de quitarla sí la menciona: se guarda.
    remove(&fx.app, &fx.admin, &fx.peliculas).await;
    save_editor_permissions(&fx, on_peliculas("view")).await;
    add(&fx.app, &fx.admin, "peliculas", "").await;
    assert_eq!(editor_permissions(&fx).await, on_peliculas("view"));
}

/// El mantenimiento sigue en una carpeta quitada, menos la purga de su papelera. Al
/// volver a añadirla quedan al menos 7 días para restaurar.
#[tokio::test]
async fn adding_a_folder_back_recovers_its_trash() {
    let fx = EditFixture::new().await;
    fx.put("vencido.txt", b"v");
    fx.put("reciente.txt", b"r");
    let expired = fx.trash(&fx.editor, &["vencido.txt"]).await.remove(0);
    start_upload(&fx, "a.bin", 4).await;
    fx.app.advance(Duration::days(20));
    fx.trash(&fx.editor, &["reciente.txt"]).await;
    remove(&fx.app, &fx.admin, &fx.peliculas).await;
    assert_eq!(staging_count(&fx), 1);

    // Día 41: lo primero venció el 30 y la subida se abandonó.
    fx.app.advance(Duration::days(21));
    maintenance::run_once(&fx.app.state).await;
    assert_eq!(staging_count(&fx), 0);
    let app = fx.app.restart().await;
    let fx = EditFixture { app, ..fx };
    maintenance::run_once(&fx.app.state).await;
    assert_eq!(fx.trash_dir_names().len(), 2);

    let id = add(&fx.app, &fx.admin, "peliculas", "").await;
    assert_eq!(id, fx.peliculas);
    let mut entries: Vec<(String, String)> = fx
        .trash_entries(&fx.editor)
        .await
        .iter()
        .map(|entry| {
            let text = |field: &str| entry[field].as_str().expect(field).to_owned();
            (text("name"), text("purge_after"))
        })
        .collect();
    entries.sort();
    assert_eq!(
        entries,
        [
            // El suyo cae más tarde que el margen: no cambia.
            ("reciente.txt", "2027-01-25T12:00:00.000Z"),
            ("vencido.txt", "2027-01-23T12:00:00.000Z"),
        ]
        .map(|(name, at)| (name.to_owned(), at.to_owned()))
    );

    fx.app.advance(Duration::days(6));
    maintenance::run_once(&fx.app.state).await;
    let restore = Req::post(&fx.url(&format!("trash/{expired}/restore")));
    let resp = fx.app.send(restore.session(&fx.editor)).await;
    assert_eq!(resp.status, StatusCode::OK, "{}", resp.text());
    assert_eq!(fx.read("vencido.txt"), b"v");
    // Y la purga vuelve a su ritmo.
    fx.app.advance(Duration::days(4));
    maintenance::run_once(&fx.app.state).await;
    assert_eq!(fx.trash_dir_names(), [""; 0]);
}

/// Una añadida que desapareció sigue en la lista sin disponibilidad; cuando vuelve, se
/// reabre sin reiniciar añadiéndola otra vez.
#[tokio::test]
async fn a_missing_folder_is_reopened_when_it_returns() {
    let (app, admin) = setup().await;
    let id = add(&app, &admin, DISK, "Fotos").await;
    let rename = |shares: &Path, from: &str, to: &str| {
        let disk = shares.join(DISK);
        // En Windows una tarea del estado anterior puede tenerla aún abierta.
        let mut attempt = 0;
        while let Err(error) = std::fs::rename(disk.join(from), disk.join(to)) {
            attempt += 1;
            assert!(attempt < 50, "renombra la carpeta: {error}");
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
    };
    let app = app
        .restart_with(|shares| rename(shares, "Fotos", "Fotos viejas"))
        .await;
    let body = get_ok(&app, &admin, SHARES).await;
    let share = body["shares"]
        .as_array()
        .expect("shares")
        .iter()
        .find(|share| share["id"] == id.as_str())
        .expect("sigue en la lista");
    assert_eq!(share["available"], false);
    assert_eq!(share["path"], "Fotos");
    assert_eq!(disk_use(&app, &admin).await, "folders");
    let resp = get(&app, &admin, &share_url(&id, "entries", "")).await;
    app.assert_error(&resp, StatusCode::SERVICE_UNAVAILABLE, "SHARE_UNAVAILABLE");
    let resp = app.add_share(&admin, DISK, "Fotos").await;
    app.assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
    assert_eq!(message(&resp), "Esta carpeta ya no existe.");
    // Sigue reservando su sitio.
    let resp = app.add_share(&admin, DISK, "").await;
    app.assert_error(&resp, StatusCode::CONFLICT, "CONFLICT");

    rename(app.shares_dir(), "Fotos viejas", "Fotos");
    let (_, folders) = statuses(&app, &admin, "").await;
    assert!(folders.contains(&"Fotos: available".to_owned()));
    assert_eq!(add(&app, &admin, DISK, "Fotos").await, id);
    let listing = get_ok(&app, &admin, &share_url(&id, "entries", "")).await;
    assert_eq!(column(&listing, "entries", "name"), ["2024"]);
}

/// Una carpeta de un disco que ya no está montado se puede quitar.
#[tokio::test]
async fn a_folder_of_an_absent_disk_can_be_removed() {
    let (app, admin) = setup().await;
    let id = add(&app, &admin, DISK, "Fotos").await;
    let app = app
        .restart_with(|shares| {
            let mut attempt = 0;
            while let Err(error) = std::fs::remove_dir_all(shares.join(DISK)) {
                attempt += 1;
                assert!(attempt < 50, "quita el disco: {error}");
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
        })
        .await;
    assert_eq!(
        names(&app, &admin).await,
        ["archivos", "Fotos", "peliculas"]
    );
    let resp = app.add_share(&admin, DISK, "Fotos").await;
    app.assert_error(&resp, StatusCode::NOT_FOUND, "NOT_FOUND");
    assert_eq!(message(&resp), "Ese disco no está montado.");
    remove(&app, &admin, &id).await;
    assert_eq!(names(&app, &admin).await, ["archivos", "peliculas"]);
}
