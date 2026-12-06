//! Confinamiento de rutas (§6 seguridad, ADR 0007): `cap-std` frente a escapes por
//! `..`, symlinks relativos y absolutos, y carreras de sustitución por symlink.
//! También comprueba `openat2` directo con `RESOLVE_BENEATH`.
#![cfg(target_os = "linux")]

use std::fs;
use std::io::Read;
use std::os::unix::fs::symlink;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use cap_std::ambient_authority;
use cap_std::fs::Dir;

/// share/{a.txt, sub/b.txt, link_in -> sub, link_out -> ../outside,
/// abs_link -> <outside absoluto>, broken -> nada}; outside/secret.txt.
fn fixture() -> tempfile::TempDir {
    let tmp = tempfile::tempdir().expect("tmp");
    let share = tmp.path().join("share");
    let outside = tmp.path().join("outside");
    fs::create_dir_all(share.join("sub")).unwrap();
    fs::create_dir_all(&outside).unwrap();
    fs::write(share.join("a.txt"), "A").unwrap();
    fs::write(share.join("sub/b.txt"), "B").unwrap();
    fs::write(outside.join("secret.txt"), "SECRET").unwrap();
    symlink("sub", share.join("link_in")).unwrap();
    symlink("../outside", share.join("link_out")).unwrap();
    symlink(&outside, share.join("abs_link")).unwrap();
    symlink("no-existe", share.join("broken")).unwrap();
    tmp
}

fn open_share(tmp: &Path) -> Dir {
    Dir::open_ambient_dir(tmp.join("share"), ambient_authority()).expect("abre share")
}

fn read(dir: &Dir, path: &str) -> std::io::Result<String> {
    let mut s = String::new();
    dir.open(path)?.read_to_string(&mut s)?;
    Ok(s)
}

#[test]
fn cap_std_allows_paths_inside_the_share() {
    let tmp = fixture();
    let dir = open_share(tmp.path());
    assert_eq!(read(&dir, "a.txt").unwrap(), "A");
    assert_eq!(read(&dir, "sub/b.txt").unwrap(), "B");
    assert_eq!(
        read(&dir, "link_in/b.txt").unwrap(),
        "B",
        "symlink interno válido"
    );
    assert_eq!(
        read(&dir, "sub/../a.txt").unwrap(),
        "A",
        "`..` que no sale del share"
    );
}

#[test]
fn cap_std_blocks_every_escape() {
    let tmp = fixture();
    let dir = open_share(tmp.path());
    for path in [
        "../outside/secret.txt",
        "sub/../../outside/secret.txt",
        "link_out/secret.txt",
        "abs_link/secret.txt",
        "/etc/passwd",
    ] {
        let err = read(&dir, path).expect_err(path);
        println!("{path:<32} → {err}");
    }
    assert!(read(&dir, "broken").is_err());
}

#[test]
fn cap_std_lists_external_symlinks_without_following_them() {
    let tmp = fixture();
    let dir = open_share(tmp.path());
    let meta = dir
        .symlink_metadata("link_out")
        .expect("metadatos del enlace");
    assert!(meta.file_type().is_symlink());
    // Se puede leer el destino para decidir si está fuera, pero nunca se expone.
    let target = dir.read_link("link_out").expect("read_link");
    assert_eq!(target, Path::new("../outside"));
    let names: Vec<String> = dir
        .entries()
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert!(names.contains(&"link_out".to_owned()));
}

#[test]
fn cap_std_mutations_stay_confined() {
    let tmp = fixture();
    let dir = open_share(tmp.path());
    dir.create_dir("nueva").unwrap();
    dir.rename("a.txt", &dir, "nueva/a.txt").unwrap();
    assert!(dir.rename("nueva/a.txt", &dir, "../escapado.txt").is_err());
    assert!(dir.create_dir("link_out/creada").is_err());
    assert!(dir.remove_file("link_out/secret.txt").is_err());
    assert!(tmp.path().join("outside/secret.txt").exists());
    assert!(!tmp.path().join("escapado.txt").exists());
}

#[test]
fn cap_std_survives_symlink_swap_race() {
    let tmp = fixture();
    let share = tmp.path().join("share");
    fs::create_dir(share.join("swap_dir")).unwrap();
    fs::write(share.join("swap_dir/secret.txt"), "OK").unwrap();
    symlink("swap_dir", share.join("swap")).unwrap();
    symlink("../outside", share.join("swap_evil")).unwrap();

    let stop = Arc::new(AtomicBool::new(false));
    let swapper = {
        let stop = Arc::clone(&stop);
        let share = share.clone();
        std::thread::spawn(move || {
            let mut evil = false;
            while !stop.load(Ordering::Relaxed) {
                // `swap` alterna atómicamente entre el directorio interno y el externo.
                let src = if evil {
                    "swap_dir_link"
                } else {
                    "swap_evil_link"
                };
                let _ = fs::remove_file(share.join(src));
                let target = if evil { "swap_dir" } else { "../outside" };
                symlink(target, share.join(src)).unwrap();
                fs::rename(share.join(src), share.join("swap")).unwrap();
                evil = !evil;
            }
        })
    };

    let dir = open_share(tmp.path());
    let (mut ok, mut denied, mut leaked) = (0, 0, 0);
    for _ in 0..20_000 {
        match read(&dir, "swap/secret.txt") {
            Ok(s) if s == "SECRET" => leaked += 1,
            Ok(_) => ok += 1,
            Err(_) => denied += 1,
        }
    }
    stop.store(true, Ordering::Relaxed);
    swapper.join().unwrap();
    println!("carrera: lecturas internas {ok}, denegadas {denied}, fugas {leaked}");
    assert_eq!(leaked, 0, "cap-std leyó fuera del share durante la carrera");
}

#[test]
fn raw_openat2_resolve_beneath() {
    use rustix::fs::{open, openat2, Mode, OFlags, ResolveFlags};
    let tmp = fixture();
    let dirfd = open(
        tmp.path().join("share"),
        OFlags::DIRECTORY | OFlags::RDONLY | OFlags::CLOEXEC,
        Mode::empty(),
    )
    .unwrap();
    let flags = ResolveFlags::BENEATH | ResolveFlags::NO_MAGICLINKS;
    let try_open = |p: &str| {
        openat2(
            &dirfd,
            p,
            OFlags::RDONLY | OFlags::CLOEXEC,
            Mode::empty(),
            flags,
        )
    };
    match try_open("a.txt") {
        Ok(_) => println!("openat2 disponible en este kernel"),
        Err(e) if e == rustix::io::Errno::NOSYS => {
            println!("openat2 NO disponible (ENOSYS): cap-std usa su resolución manual");
            return;
        }
        Err(e) => panic!("fallo inesperado: {e}"),
    }
    assert!(try_open("link_in/b.txt").is_ok());
    for p in [
        "../outside/secret.txt",
        "link_out/secret.txt",
        "abs_link/secret.txt",
        "/etc/passwd",
    ] {
        let err = try_open(p).expect_err(p);
        println!("openat2 {p:<24} → {err:?}");
    }
}
