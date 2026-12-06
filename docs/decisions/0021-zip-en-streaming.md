# 0021. ZIP sin compresión en streaming con `zip`

- Estado: aceptada
- Fecha: 2026-12-06
- Requisitos: RF-6, §6 (archivos grandes)

## Contexto
La descarga ZIP debe admitir ZIP64 y miles de entradas sin cargar el archivo en
memoria ni en disco. Pruebas en `docs/spikes/fase0.md` §2.

## Decisión
1. Crate `zip` (9.x) con `default-features = false`: solo `Stored`, sin códecs ni
   código C.
2. `ZipWriter::new_stream` escribe sobre un `Write` sin `Seek`. Se ejecuta en
   `spawn_blocking` y envía los bytes al cuerpo de axum por un canal acotado
   (contrapresión).
3. `large_file(true)` se activa antes de cada entrada cuyo tamaño (`stat`) supere
   4 GiB.
4. Los archivos se leen a través del `Dir` del share (ADR 0020).

## Consecuencias
Pruebas en la fase 2: más de 65 535 entradas, una entrada mayor de 4 GiB y cliente
que cancela la descarga (el hilo debe terminar).
