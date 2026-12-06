//! Mide el tamaño que añaden las bibliotecas candidatas al binario musl.
//! `size_probe` con la feature por defecto enlaza las tres; el binario `baseline`
//! (vacío) sirve de referencia.
use std::io::Write;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let Some(path) = args.get(1) else { return };
    let bytes = std::fs::read(path).unwrap_or_default();
    let text = pdf_extract::extract_text_from_mem(&bytes)
        .map(|t| t.len())
        .unwrap_or(0);
    let dir = cap_std::fs::Dir::open_ambient_dir(".", cap_std::ambient_authority());
    let opened = dir.map(|d| d.open("x").is_ok()).unwrap_or(false);
    let mut zip = zip::ZipWriter::new_stream(std::io::sink());
    let opts =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    let _ = zip
        .start_file("a", opts)
        .and_then(|()| Ok(zip.write_all(&bytes)?));
    let _ = zip.finish();
    println!("{text} {opened} {}", crc32fast::hash(&bytes));
}
