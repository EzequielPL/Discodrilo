# 0030. Distribución y entrega

- Estado: aceptada
- Fecha: 2026-12-09
- Requisitos: §4, §6 (imagen), §8, §9; precisa ADR 0002

## Decisión
1. **Base**: Alpine (ADR 0002) con el binario musl estático; `docker exec … sh` sirve
   para diagnosticar y trae zona horaria.
2. **Sin `HEALTHCHECK`**: no está en los requisitos y lanzaría procesos periódicos
   en el contenedor. La salud se comprueba desde fuera con
   `GET /api/v1/setup/status`.
3. **Parada ordenada**: el binario, como PID 1, atiende `SIGTERM`/`SIGINT` (`docker
   stop`): deja de aceptar conexiones, termina las peticiones en curso con un plazo,
   mata los hijos de extracción PDF y cierra SQLite.
4. **CI**: el job de imagen arranca el contenedor (prueba de humo: responde
   `/api/v1/setup/status` y se detiene con `docker stop` sin esperar al `SIGKILL`) y
   falla si la imagen supera **30 MB**.
5. **Release**: un tag `v*` publica `amd64` y `arm64` en
   `ghcr.io/ezequielpl/discodrilo` (minúsculas) con la versión y `latest` (no en
   prereleases). Sin CHANGELOG. El tag lo crea el usuario. Desde la 1.1.1, cada versión
   se publica además a mano como *release* de GitHub, que es lo que consulta el aviso de
   versiones nuevas (ADR 0031); hasta entonces no se creaban.
6. **Copia de seguridad**: solo documentada (parar y copiar `/data`, o con un
   contenedor auxiliar); sin comando propio.
7. **README** completo según §8.5, con capturas generadas con Playwright sobre la
   aplicación real (claro y oscuro, escritorio y móvil) en `docs/screenshots`.
8. **Aceptación** (`tests/acceptance`): se ejecutan sobre la imagen construida las
   filas 1–5 y 7 (incluida la subida de 20 GB) más un montaje `:ro` real y una
   prueba de humo arm64 con emulación. La fila 6 (30 días) queda cubierta por las
   pruebas automáticas con reloj manual. La fila 8, al crear el tag.

## Fuera de alcance
`HEALTHCHECK`, comando de copia de seguridad, CHANGELOG, otras
arquitecturas, firma de imagen y SBOM.

## Precisiones (2026-12-09)
- **Plazo de parada**: 7 s (`SHUTDOWN_GRACE` en `main.rs`) desde `SIGTERM`/`SIGINT`
  (Ctrl+C en Windows). Después se cortan las peticiones en curso (las subidas tus se
  reanudan), se detiene la tarea de mantenimiento, se cierra el pool SQLite (como
  mucho 2 s; la última conexión hace el checkpoint del WAL) y el runtime se destruye
  sin esperar más de 0,5 s a tareas bloqueantes. Los hijos PDF mueren con su
  petición (`kill_on_drop`) o con el padre (`PDEATHSIG`). Cabe en los 10 s que
  `docker stop` espera por defecto en Linux; el Docker Desktop 29.10.1 de desarrollo
  mató a los ~4 s sin `-t`, así que la CI usa `docker stop -t 15` y para paradas con
  transferencias largas se recomienda `--stop-timeout 15`. `STOPSIGNAL SIGTERM`
  explícito. Hasta el 2026-12-19 eran 8 s y 1 s, pero en un runner de la CI SQLite no
  llegó a cerrar en 1 s tras el plazo.
- **30 MB = 30 000 000 bytes** del sistema de archivos sin comprimir, medido con
  `docker export` de un contenedor creado. `docker image inspect -f '{{.Size}}'` no
  sirve: con el almacén containerd suma también las capas comprimidas (28,5 MB en
  amd64) o solo cuenta estas si la imagen no está desempaquetada (8,7 MB en arm64).
  Medido: amd64 19 062 784 bytes (binario 9 603 016), arm64 18 564 608 (binario
  8 870 048); comprimida unos 8,4–8,7 MB.
- **Volúmenes**: solo `/data` es `VOLUME`. `/shares` no: cada carpeta compartida la
  monta el usuario en `/shares/<nombre>`; un volumen anónimo ahí no aporta nada y
  deja volúmenes huérfanos.
- **Etiquetas OCI** fijas en el Dockerfile: `title`, `description`, `source`
  (`https://github.com/EzequielPL/Discodrilo`) y `licenses` (`MIT`). Versión, revisión
  y fecha las añade `docker/metadata-action` en el release.
- **Versiones fijadas** (publicadas hace ≥ 2 semanas): `node:22.23.5-alpine3.23`,
  `rust:1.99.1-alpine3.22` (aporta Alpine, musl-dev, zig y tzdata del build),
  `cargo-zigbuild@0.24.1` y `alpine:3.22` (recibe parches 3.22.x). El compilador lo
  fija `rust-toolchain.toml`, igual que en la CI (una versión concreta desde el
  2026-12-09, ver abajo).
- **Release**: el nombre de la imagen se calcula en minúsculas desde
  `github.repository` (`EzequielPL/Discodrilo` → `ghcr.io/ezequielpl/discodrilo`).
  `latest` solo por la regla explícita (tag sin `-`; `flavor: latest=false`). La CI
  ya no se lanza en push de tags: el tag la ejecuta una vez desde `release.yml`.
- **Memoria al compilar**: `--build-arg BUILD_JOBS=N` limita los trabajos de cargo.

## Precisiones tras la auditoría final (2026-12-09)
- **Compilador fijado**: `rust-toolchain.toml` usa `1.100.1` (la versión con la que se
  probó todo), no `stable`, para que la CI y la imagen sean reproducibles.
- **Dependencias**: `serde_json` 1.0.157 y `serde` 1.0.230 (avisos RUSTSEC-2026-0649,
  0650 y 0659; `serde` 1.0.229 retirado).
- **`TZ`**: solo afecta a las herramientas del contenedor; el binario registra en UTC
  y la web usa la hora del navegador.
- **Aceptación**: hecha en Docker Desktop (Windows, NTFS); la fila 5 (dueño y
  permisos) conviene repetirla en un host Linux.
- **Pendiente para 0.1.x** (no bloquea v0.1.0): hora local en las entradas del ZIP;
  `sqlx` 0.9 por RUSTSEC-2026-0459 (SQLite empaquetado); prueba de disco lleno a
  mitad de subida; aviso al arrancar y mensaje específico si `PUID` no puede
  escribir en un share; `TRUSTED_PROXIES` con CIDR; conservar `--group-add`;
  registrar la señal de parada antes de inicializar; vitest 5 (avisos solo de
  desarrollo).
