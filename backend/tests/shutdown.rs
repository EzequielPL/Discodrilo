//! Parada ordenada del binario real (ADR 0030 §3): con `SIGTERM` o `SIGINT` deja de
//! aceptar conexiones, espera a las peticiones en curso con un plazo, cierra SQLite y
//! sale con código 0, antes de que `docker stop` llegue al `SIGKILL` (10 s).
#![cfg(unix)]

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

use nix::sys::signal::{kill, Signal};
use nix::unistd::{getegid, geteuid, Pid};

/// `docker stop` espera 10 s antes de matar el proceso.
const DOCKER_STOP_TIMEOUT: Duration = Duration::from_secs(10);

struct Server {
    child: Child,
    port: u16,
    dir: tempfile::TempDir,
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn free_port() -> u16 {
    TcpListener::bind("127.0.0.1:0")
        .and_then(|listener| listener.local_addr())
        .expect("puerto libre")
        .port()
}

fn start() -> Server {
    let dir = tempfile::tempdir().expect("directorio temporal");
    let shares = dir.path().join("shares");
    std::fs::create_dir_all(shares.join("docs")).expect("share de prueba");
    let port = free_port();
    let child = Command::new(env!("CARGO_BIN_EXE_discodrilo"))
        .env_clear()
        .env("DISCODRILO_SHARES_DIR", &shares)
        .env("DISCODRILO_DATA_DIR", dir.path().join("data"))
        // Sin contactar con GitHub.
        .env("DISCODRILO_RELEASES_URL", "http://127.0.0.1:9/")
        .env("PORT", port.to_string())
        // Si las pruebas corren como root, el binario no cambia de usuario.
        .env("PUID", geteuid().as_raw().to_string())
        .env("PGID", getegid().as_raw().to_string())
        .env("RUST_LOG", "info")
        .env("NO_COLOR", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("arrancar el binario");
    let mut server = Server { child, port, dir };
    wait_ready(&mut server);
    server
}

fn setup_status(port: u16) -> Option<String> {
    let mut stream = TcpStream::connect(("127.0.0.1", port)).ok()?;
    stream.set_read_timeout(Some(Duration::from_secs(5))).ok()?;
    stream
        .write_all(
            b"GET /api/v1/setup/status HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n",
        )
        .ok()?;
    let mut response = String::new();
    stream.read_to_string(&mut response).ok()?;
    Some(response)
}

fn wait_ready(server: &mut Server) {
    let deadline = Instant::now() + Duration::from_secs(30);
    while Instant::now() < deadline {
        if let Some(status) = server.child.try_wait().expect("estado del hijo") {
            panic!("el binario terminó al arrancar: {status}");
        }
        if let Some(response) = setup_status(server.port) {
            assert!(response.starts_with("HTTP/1.1 200"), "{response}");
            assert!(response.contains("setup_required"), "{response}");
            return;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    panic!("el binario no respondió a tiempo");
}

/// Envía la señal y espera la salida; devuelve el tiempo y el registro.
fn stop(server: &mut Server, signal: Signal) -> (Duration, String) {
    let pid = Pid::from_raw(i32::try_from(server.child.id()).expect("pid"));
    let started = Instant::now();
    kill(pid, signal).expect("enviar la señal");
    let status = loop {
        if let Some(status) = server.child.try_wait().expect("estado del hijo") {
            break status;
        }
        assert!(
            started.elapsed() < DOCKER_STOP_TIMEOUT,
            "no terminó antes del SIGKILL de docker stop"
        );
        std::thread::sleep(Duration::from_millis(20));
    };
    let elapsed = started.elapsed();
    let mut log = String::new();
    for pipe in [
        server
            .child
            .stdout
            .take()
            .map(|p| Box::new(p) as Box<dyn Read>),
        server
            .child
            .stderr
            .take()
            .map(|p| Box::new(p) as Box<dyn Read>),
    ]
    .into_iter()
    .flatten()
    {
        let mut pipe = pipe;
        pipe.read_to_string(&mut log).expect("leer el registro");
    }
    assert!(status.success(), "salida {status}; registro:\n{log}");
    (elapsed, log)
}

fn assert_clean_database(data: &Path, log: &str) {
    assert!(log.contains("base de datos cerrada"), "{log}");
    assert!(log.contains("Discodrilo detenido"), "{log}");
    assert!(!log.contains("ERROR"), "{log}");
    // Con el pool cerrado, SQLite hace el checkpoint y no deja un WAL con datos.
    let wal = data.join(format!("{}-wal", discodrilo::db::DATABASE_FILE));
    let wal_len = std::fs::metadata(&wal).map_or(0, |m| m.len());
    assert_eq!(wal_len, 0, "WAL sin aplicar: {}", wal.display());
}

#[test]
fn sigterm_and_sigint_stop_quickly_with_idle_connections() {
    for signal in [Signal::SIGTERM, Signal::SIGINT] {
        let mut server = start();
        // Una conexión abierta sin petición no retrasa la parada.
        let _idle = TcpStream::connect(("127.0.0.1", server.port)).expect("conexión ociosa");
        let (elapsed, log) = stop(&mut server, signal);
        assert!(
            elapsed < Duration::from_secs(3),
            "{signal}: {elapsed:?}\n{log}"
        );
        assert!(log.contains("parada solicitada"), "{log}");
        assert!(!log.contains("plazo de parada vencido"), "{log}");
        assert_clean_database(&server.dir.path().join("data"), &log);
    }
}

#[test]
fn sigterm_cuts_requests_in_flight_after_the_grace_period() {
    let mut server = start();
    // Petición en curso que nunca termina: el cuerpo anunciado no llega entero.
    let mut stream = TcpStream::connect(("127.0.0.1", server.port)).expect("conexión");
    stream
        .write_all(
            b"POST /api/v1/setup HTTP/1.1\r\nHost: localhost\r\nX-CSRF-Token: x\r\n\
              Content-Type: application/json\r\nContent-Length: 1000\r\n\r\n{\"username\"",
        )
        .expect("petición a medias");
    std::thread::sleep(Duration::from_millis(200));
    let (elapsed, log) = stop(&mut server, Signal::SIGTERM);
    assert!(
        elapsed >= Duration::from_secs(6),
        "no esperó a la petición en curso: {elapsed:?}\n{log}"
    );
    assert!(log.contains("plazo de parada vencido"), "{log}");
    assert_clean_database(&server.dir.path().join("data"), &log);
}
