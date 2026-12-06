# Fase 0 — Pruebas técnicas

- Fecha: 2026-12-06
- Código: `spikes/fase0/` (crate desechable, fuera del workspace y de la CI)
- Entorno: Docker Desktop 29.10.1 (kernel WSL2), `rust:1-alpine`, Rust 1.100.1,
  musl. arm64 compilado en cruzado con `cargo-zigbuild` y ejecutado con emulación.

## Resumen

| Riesgo (plan aprobado) | Resultado | Viable |
|---|---|---|
| Confinamiento de rutas y symlinks | `cap-std` bloquea todos los escapes, incluida una carrera de sustitución por symlink, con y sin `openat2` | Sí |
| ZIP64 en streaming | `zip` sin `Seek`: 70 000 entradas y una entrada de 4,5 GiB en 8,6 s | Sí |
| Extracción de texto PDF | `pdf-extract` funciona, pero **entra en pánico con PDF corruptos y no acota la memoria** | Sí, con mitigaciones |
| musl `amd64`/`arm64` | Las tres bibliotecas compilan y pasan las pruebas en ambas | Sí |
| Tamaño | +1,17 MB (amd64) y +1,09 MB (arm64) por las tres bibliotecas | Sí (imagen actual 16,4 MB) |

## 1. Confinamiento de rutas — `cap-std` 4.0.3

Prueba: `tests/confinement.rs` (solo Linux).

| Caso | amd64 | arm64 | amd64 sin `openat2` |
|---|---|---|---|
| `a.txt`, `sub/b.txt`, symlink interno, `sub/../a.txt` | permitido | permitido | permitido |
| `../outside/…`, `sub/../../outside/…` | bloqueado | bloqueado | bloqueado |
| symlink relativo y absoluto hacia fuera | bloqueado | bloqueado | bloqueado |
| ruta absoluta `/etc/passwd` | bloqueado | bloqueado | bloqueado |
| crear, renombrar y borrar a través de un symlink externo | bloqueado | — | — |
| Carrera: 20 000 lecturas mientras otro hilo alterna el symlink | 0 fugas | 0 fugas | 0 fugas |

- El error es siempre «a path led outside of the filesystem»: se traduce a un error
  de dominio sin revelar rutas.
- `symlink_metadata` y `read_link` permiten listar un enlace externo como
  deshabilitado sin seguirlo (ADR 0007).
- Kernels sin `openat2` (< 5.6, frecuente en NAS) simulados con seccomp (`ENOSYS`):
  `cap-std` usa su resolución manual y mantiene el confinamiento.
- `openat2` directo con `rustix` también funciona (`EXDEV`), pero no aporta nada
  sobre `cap-std` y no tiene alternativa en kernels antiguos.

## 2. ZIP sin compresión en streaming — `zip` 9.9.0

Prueba: `tests/zip64.rs`. Con `default-features = false` (sin códecs, sin código C).

- `ZipWriter::new_stream` escribe sobre un `Write` sin `Seek`, como un cuerpo HTTP.
- 70 000 entradas (> 65 535): el ZIP resultante se lee correctamente.
- Entrada de 4,5 GiB más otra pequeña: archivo de 4 831 838 595 bytes, legible, en
  8,6 s (≈ 530 MB/s, amd64).
- Para tamaños > 4 GiB hay que activar `large_file(true)` **antes** de escribir la
  entrada: el servidor conoce el tamaño por `stat`.
- El escritor es síncrono: en el servidor corre en `spawn_blocking` y envía los bytes
  al cuerpo de axum por un canal acotado (contrapresión). El propio crate documenta
  ese patrón.
- ZIP64 no se ejecutó en arm64 (4,5 GiB con emulación); la prueba de 70 000
  entradas sí pasó.

## 3. Texto de PDF — `pdf-extract` 0.12.1

Prueba: `tests/pdf.rs`.

| Caso | Resultado |
|---|---|
| Texto con acentos (WinAnsi) | Correcto: «Año de pruebas Discodrilo» |
| PDF cifrado (RC4 128, contraseña de usuario) | Error `Decryption(IncorrectPassword)`, sin pánico |
| 400 PDF mutados o truncados | 258 errores y **28 pánicos (7 %)** |
| Bomba de descompresión, 1 MiB de contenido (PDF de 3 KiB) | 0,3 s, 78 MB de RAM |
| … 4 MiB (PDF de 12 KiB) | 1,3 s, 307 MB |
| … 16 MiB (PDF de 48 KiB) | 5,3 s, 1,2 GB |
| … 64 MiB (PDF de ~190 KiB) | **Agotó los 8 GB de la VM de Docker** |
| Prevalidación con presupuesto de 2 MiB ante una bomba de 256 MiB (PDF de 763 KiB) | Rechazada en 3,7 ms (25 ms en arm64), sin aumento de memoria |

Conclusiones:

- Un PDF de menos de 1 MB (dentro del límite de RF-11) puede tumbar el servidor. El
  coste es ≈ 75 MB de RAM y ≈ 0,3 s por MiB de contenido descomprimido.
- Un pánico en `pdf-extract` con el perfil actual (`panic = "abort"`) **mata el
  proceso entero**.
- Un timeout asíncrono no detiene un hilo bloqueante: el tiempo solo se acota
  limitando la entrada.
- `pdf-extract` usa `lopdf` 0.42, que no tiene descompresión con límite: la
  prevalidación debe inflar los streams `FlateDecode` con `flate2` y un tope propio.

## Propuestas (aprobadas el 2026-12-06: ADR 0020, 0021 y 0022)

1. **Confinamiento con `cap-std`**: un `cap_std::fs::Dir` por share como única puerta
   al disco en `backend/src/filesystem`. Descartar `openat2` directo.
2. **ZIP con `zip`** (`default-features = false`) en `spawn_blocking` y canal acotado;
   `large_file` según `stat`.
3. **PDF con `pdf-extract`, con cuatro defensas obligatorias**:
   1. Prevalidación: inflar con tope los streams `FlateDecode` y rechazar si el
      contenido total supera **2 MiB** (≈ 150 MB y ≈ 0,7 s en el peor caso), o si hay
      filtros desconocidos. Error: `UNSUPPORTED_FILE_TYPE`.
   2. `panic = "unwind"` en el perfil release, en lugar de `"abort"`, y extracción en
      `spawn_blocking`: un pánico se convierte en `JoinError` → `UNSUPPORTED_FILE_TYPE`.
      Coste de tamaño a medir en la fase 1.
   3. Como máximo una extracción PDF a la vez (semáforo).
   4. Salida truncada a 1 MB (ADR 0009).
4. **Alternativa descartada**: no extraer texto de PDF en
   `read_file` (RF-11 lo exige, así que requeriría cambiar el requisito). El visor
   web (RF-9) muestra el PDF en el navegador y no necesita extraer texto.

## No cubierto

- ZIP64 de 4,5 GiB en arm64 (solo con emulación lenta; se repetirá en la fase 2).
- Pruebas en hardware arm64 real y en un kernel antiguo real (se simuló con seccomp).
- Otros filtros de PDF (LZW, RunLength) en la prevalidación: se definen en la fase de
  implementación.
