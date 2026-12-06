//! PDF: extracción de texto con `pdf-extract`, robustez ante entradas hostiles y
//! comportamiento ante bombas de descompresión (RF-9, RF-11, ADR 0009).

use std::io::Write;
use std::panic;
use std::time::Instant;

use lopdf::content::{Content, Operation};
use lopdf::{
    dictionary, Document, EncryptionState, EncryptionVersion, Object, Permissions, Stream,
};

fn build_doc(content: Vec<u8>, compressed: bool) -> Document {
    let mut doc = Document::with_version("1.5");
    let pages_id = doc.new_object_id();
    let font_id = doc.add_object(dictionary! {
        "Type" => "Font", "Subtype" => "Type1", "BaseFont" => "Helvetica",
        "Encoding" => "WinAnsiEncoding",
    });
    let resources_id = doc.add_object(dictionary! { "Font" => dictionary! { "F1" => font_id } });
    let stream = if compressed {
        let mut enc = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::best());
        enc.write_all(&content).expect("comprime");
        Stream::new(
            dictionary! { "Filter" => "FlateDecode" },
            enc.finish().expect("comprime"),
        )
    } else {
        Stream::new(dictionary! {}, content)
    };
    let content_id = doc.add_object(stream);
    let page_id = doc.add_object(dictionary! {
        "Type" => "Page", "Parent" => pages_id, "Contents" => content_id,
    });
    doc.objects.insert(
        pages_id,
        Object::Dictionary(dictionary! {
            "Type" => "Pages", "Kids" => vec![page_id.into()], "Count" => 1,
            "Resources" => resources_id,
            "MediaBox" => vec![0.into(), 0.into(), 595.into(), 842.into()],
        }),
    );
    let catalog_id = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
    doc.trailer.set("Root", catalog_id);
    doc
}

fn text_content(text: &[u8]) -> Vec<u8> {
    Content {
        operations: vec![
            Operation::new("BT", vec![]),
            Operation::new("Tf", vec!["F1".into(), 24.into()]),
            Operation::new("Td", vec![72.into(), 700.into()]),
            Operation::new("Tj", vec![Object::string_literal(text.to_vec())]),
            Operation::new("ET", vec![]),
        ],
    }
    .encode()
    .expect("contenido")
}

fn save(mut doc: Document) -> Vec<u8> {
    let mut buf = Vec::new();
    doc.save_to(&mut buf).expect("guarda");
    buf
}

/// Memoria residente máxima del proceso (Linux).
fn peak_rss_kib() -> Option<u64> {
    let status = std::fs::read_to_string("/proc/self/status").ok()?;
    let line = status.lines().find(|l| l.starts_with("VmHWM:"))?;
    line.split_whitespace().nth(1)?.parse().ok()
}

#[test]
fn extracts_text_with_accents() {
    // "Año de pruebas" en WinAnsi (ñ = 0xF1).
    let pdf = save(build_doc(
        text_content(b"A\xf1o de pruebas Discodrilo"),
        true,
    ));
    let text = pdf_extract::extract_text_from_mem(&pdf).expect("extrae");
    assert!(
        text.contains("Año de pruebas Discodrilo"),
        "texto: {text:?}"
    );
}

#[test]
fn encrypted_pdf_is_detected() {
    let mut doc = build_doc(text_content(b"secreto"), true);
    let file_id = Object::string_literal(b"0123456789abcdef".to_vec());
    doc.trailer.set("ID", vec![file_id.clone(), file_id]);
    let version = EncryptionVersion::V2 {
        document: &doc,
        owner_password: "propietario",
        user_password: "usuario",
        key_length: 128,
        permissions: Permissions::all(),
    };
    let state = EncryptionState::try_from(version).expect("estado de cifrado");
    doc.encrypt(&state).expect("cifra");
    let pdf = save(doc);
    let result = panic::catch_unwind(|| pdf_extract::extract_text_from_mem(&pdf));
    println!(
        "PDF cifrado sin contraseña → {:?}",
        result.as_ref().map(|r| r.as_ref().map(String::len))
    );
    assert!(
        result.is_ok(),
        "pdf-extract entró en pánico con un PDF cifrado"
    );
    assert!(!matches!(result, Ok(Ok(ref t)) if t.contains("secreto")));
}

#[test]
fn garbage_and_mutated_inputs_do_not_panic() {
    let valid = save(build_doc(
        text_content(b"Texto de referencia para mutar"),
        false,
    ));
    let mut panics = 0;
    let mut errors = 0;
    let total = 400;
    let mut seed: u64 = 0x5eed;
    let mut next = || {
        seed = seed
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        seed >> 33
    };
    let prev_hook = panic::take_hook();
    panic::set_hook(Box::new(|_| {}));
    for i in 0..total {
        let mut input = valid.clone();
        if i % 4 == 0 {
            input.truncate((next() as usize) % input.len());
        } else {
            for _ in 0..(1 + next() % 8) {
                let pos = (next() as usize) % input.len();
                input[pos] = next() as u8;
            }
        }
        match panic::catch_unwind(|| pdf_extract::extract_text_from_mem(&input)) {
            Err(_) => panics += 1,
            Ok(Err(_)) => errors += 1,
            Ok(Ok(_)) => {}
        }
    }
    panic::set_hook(prev_hook);
    println!("mutaciones: {total}, errores: {errors}, pánicos: {panics}");
    // No se afirma panics == 0: el objetivo es medirlo (ver docs/spikes/fase0.md).
}

/// Mitigación candidata: inflar todos los streams con un presupuesto total antes de
/// entregar el PDF a `pdf-extract`. Devuelve los bytes descomprimidos o `None` si se
/// supera el presupuesto o el PDF no se puede analizar.
fn within_content_budget(pdf: &[u8], budget: usize) -> Option<usize> {
    let doc = Document::load_mem(pdf).ok()?;
    let mut used = 0usize;
    for object in doc.objects.values() {
        if let Object::Stream(stream) = object {
            let remaining = budget.checked_sub(used)?;
            let len = if stream.filters().map(|f| f.is_empty()).unwrap_or(true) {
                stream.content.len()
            } else {
                stream
                    .decompressed_content_with_limit(remaining + 1)
                    .ok()?
                    .len()
            };
            used = used.checked_add(len)?;
            if used > budget {
                return None;
            }
        }
    }
    Some(used)
}

#[test]
fn content_budget_rejects_bombs_cheaply() {
    const BUDGET: usize = 2 * 1024 * 1024;
    let normal = save(build_doc(text_content(b"documento normal"), true));
    assert!(within_content_budget(&normal, BUDGET).is_some());

    let line = b"BT /F1 12 Tf 72 700 Td (xxxxxxxx) Tj ET\n";
    let raw: Vec<u8> = line
        .iter()
        .copied()
        .cycle()
        .take(256 * 1024 * 1024)
        .collect();
    let bomb = save(build_doc(raw, true));
    let rss_before = peak_rss_kib();
    let start = Instant::now();
    assert!(
        within_content_budget(&bomb, BUDGET).is_none(),
        "la bomba debe rechazarse"
    );
    println!(
        "presupuesto 2 MiB: bomba de 256 MiB (PDF de {} KiB) rechazada en {:.1?}; pico RSS antes {:?} KiB, después {:?} KiB",
        bomb.len() / 1024,
        start.elapsed(),
        rss_before,
        peak_rss_kib(),
    );
}

#[test]
fn decompression_bomb_cost() {
    // Operadores de texto comprimidos con zlib (BOMB_MIB, por defecto 64 MiB sin
    // comprimir): el PDF resultante cabe en el límite de entrada de 1 MB.
    let mib: usize = std::env::var("BOMB_MIB")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(64);
    let line = b"BT /F1 12 Tf 72 700 Td (xxxxxxxx) Tj ET\n";
    let raw: Vec<u8> = line
        .iter()
        .copied()
        .cycle()
        .take(mib * 1024 * 1024)
        .collect();
    let pdf = save(build_doc(raw, true));
    let rss_before = peak_rss_kib();
    let start = Instant::now();
    let result = panic::catch_unwind(|| pdf_extract::extract_text_from_mem(&pdf));
    let elapsed = start.elapsed();
    println!(
        "bomba: PDF de {} KiB → {:?} en {:.1?}; pico RSS antes {:?} KiB, después {:?} KiB",
        pdf.len() / 1024,
        result.as_ref().map(|r| r.as_ref().map(String::len)),
        elapsed,
        rss_before,
        peak_rss_kib(),
    );
    assert!(
        pdf.len() < 1_000_000,
        "el PDF de prueba debe caber en el límite de entrada"
    );
}
