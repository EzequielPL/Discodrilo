# 0002. Imagen Alpine, binario musl y un único proceso

- Estado: aceptada
- Fecha: 2026-12-05
- Requisitos: §3, §4, §6 (imagen, permisos en disco)

## Contexto
Se exige un contenedor y un proceso, binario musl, `amd64`/`arm64`, objetivo < 30 MB
y archivos creados con `PUID`/`PGID`/`UMASK`.

## Decisión
Base `alpine`, binario estático musl con el frontend embebido (`rust-embed`). El
propio binario arranca, prepara `/data` y abandona privilegios a `PUID:PGID` antes
de escuchar HTTP. Sin script de entrada que mantenga otro proceso, sin supervisor.

«Un proceso» es un único proceso de larga duración; la extracción de texto PDF
lanza hijos efímeros del mismo binario, con límites y de uno en uno (ADR 0029).

## Consecuencias
El tamaño de 30 MB se mide en la fase 7, no se da por cumplido. La compatibilidad
musl de las dependencias (PDF incluida) se comprueba en la fase 0.
