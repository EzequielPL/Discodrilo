//! ZIP sin compresión en streaming hacia un escritor sin `Seek` (RF-6, ADR 0019):
//! más de 65 535 entradas y una entrada de más de 4 GiB (ZIP64).

use std::fs::File;
use std::io::{self, BufWriter, Cursor, Read, Write};
use std::time::Instant;

use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

/// Fuerza el modo streaming: solo `Write`, como el cuerpo de una respuesta HTTP.
struct OnlyWrite<W>(W);

impl<W: Write> Write for OnlyWrite<W> {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        self.0.write(buf)
    }
    fn flush(&mut self) -> io::Result<()> {
        self.0.flush()
    }
}

fn stored() -> SimpleFileOptions {
    SimpleFileOptions::default().compression_method(CompressionMethod::Stored)
}

#[test]
fn more_than_65535_entries() {
    let mut out = Vec::new();
    {
        let mut zip = ZipWriter::new_stream(OnlyWrite(&mut out));
        for i in 0..70_000 {
            zip.start_file(format!("carpeta/{i}.txt"), stored())
                .unwrap();
            zip.write_all(b"x").unwrap();
        }
        zip.finish().unwrap();
    }
    let mut archive = ZipArchive::new(Cursor::new(out)).expect("ZIP legible");
    assert_eq!(archive.len(), 70_000);
    let mut s = String::new();
    archive
        .by_name("carpeta/69999.txt")
        .unwrap()
        .read_to_string(&mut s)
        .unwrap();
    assert_eq!(s, "x");
}

/// Pesado: escribe ~4,5 GiB en disco temporal. `cargo test -- --ignored`.
#[test]
#[ignore]
fn entry_larger_than_4_gib() {
    const SIZE: u64 = (4 << 30) + (512 << 20);
    let tmp = tempfile::NamedTempFile::new().unwrap();
    let start = Instant::now();
    {
        let file = BufWriter::with_capacity(1 << 20, tmp.reopen().unwrap());
        let mut zip = ZipWriter::new_stream(OnlyWrite(file));
        // El servidor conoce el tamaño por `stat` antes de escribir: decide ZIP64 por adelantado.
        zip.start_file(
            "grande.bin",
            stored().large_file(SIZE >= u64::from(u32::MAX)),
        )
        .unwrap();
        let chunk = vec![0u8; 1 << 20];
        let mut written = 0;
        while written < SIZE {
            let n = chunk.len().min((SIZE - written) as usize);
            zip.write_all(&chunk[..n]).unwrap();
            written += n as u64;
        }
        zip.start_file("pequeno.txt", stored()).unwrap();
        zip.write_all(b"fin").unwrap();
        zip.finish().unwrap();
    }
    let write_time = start.elapsed();
    let mut archive = ZipArchive::new(File::open(tmp.path()).unwrap()).expect("ZIP64 legible");
    let big = archive.by_name("grande.bin").unwrap();
    assert_eq!(big.size(), SIZE);
    assert_eq!(big.compressed_size(), SIZE, "sin compresión");
    drop(big);
    let mut s = String::new();
    archive
        .by_name("pequeno.txt")
        .unwrap()
        .read_to_string(&mut s)
        .unwrap();
    assert_eq!(s, "fin");
    println!(
        "ZIP64: {:.2} GiB escritos en {write_time:.1?}, archivo de {} bytes",
        SIZE as f64 / f64::from(1u32 << 30),
        tmp.as_file().metadata().unwrap().len()
    );
}
