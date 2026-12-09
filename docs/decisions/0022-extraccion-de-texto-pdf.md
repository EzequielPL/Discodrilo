# 0022. Extracción de texto PDF con defensas

- Estado: sustituida en parte por 0029 (defensas 1 y 2)
- Fecha: 2026-12-06
- Requisitos: RF-11, §6 (límites); completa ADR 0009

## Contexto
`pdf-extract` 0.12 extrae bien el texto, pero entra en pánico con el 7 % de los PDF
corruptos probados y gasta ≈ 75 MB de RAM por MiB de contenido descomprimido: un
PDF de menos de 1 MB puede agotar la memoria. Pruebas en `docs/spikes/fase0.md` §3.

## Decisión
Se usa `pdf-extract` con cuatro defensas obligatorias:
1. **Prevalidación**: antes de extraer, se inflan con `flate2` y un tope propio los
   streams `FlateDecode`. Si el contenido descomprimido total supera **2 MiB**, o
   hay un filtro desconocido, se rechaza con `UNSUPPORTED_FILE_TYPE`.
2. **Pánico recuperable**: el perfil release usa `panic = "unwind"` y la extracción
   corre en `spawn_blocking`; un pánico (`JoinError`) se responde con
   `UNSUPPORTED_FILE_TYPE`.
3. **Concurrencia 1**: un semáforo permite como máximo una extracción PDF a la vez.
4. **Salida acotada**: el texto se trunca a 1 MB (ADR 0009).

Las defensas 1 y 2 se sustituyen por la extracción en un subproceso aislado con
límites (ADR 0029): la prevalidación se saltaba y no evitaba desbordamientos de
pila ni bucles sin fin. Las defensas 3 y 4 siguen vigentes.

## Consecuencias
- `panic = "unwind"` aumenta el binario en 356 KB: 4 086 640 bytes frente a
  3 730 288 con `abort` (musl amd64, fase 1, medido el 2026-12-06).
- Pruebas en la fase 6: PDF válido con acentos, cifrado, corrupto (sin caída del
  proceso), bomba de descompresión (rechazo rápido sin crecimiento de memoria) y
  dos extracciones simultáneas.
