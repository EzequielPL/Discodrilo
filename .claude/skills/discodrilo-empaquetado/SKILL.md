---
name: discodrilo-empaquetado
description: Checklist de empaquetado, publicación y README final de Discodrilo (Dockerfile multi-stage musl, imagen multiarquitectura < 30 MB, PUID/PGID/UMASK, un proceso, release en GHCR, README en español de §8.5). Úsala al tocar Dockerfile, .github/workflows, dependencias que afecten al binario, o al escribir el README de usuario.
---

# Empaquetado y publicación

Requisitos: §3, §4, §6 (imagen, permisos en disco), §8. Decisiones: ADR 0002, 0012,
0017, 0029 (hijo PDF), 0030 (distribución; ver sus «Precisiones»).

## Imagen

- Multi-stage: frontend → binario musl con `rust-embed` → `alpine`. Las etapas de
  build usan `--platform=$BUILDPLATFORM` y compilan en cruzado con `cargo zigbuild`;
  la etapa final no ejecuta `RUN` (evita emulación en arm64).
- Imágenes base y `cargo-zigbuild` con versión fijada (publicada hace ≥ 2 semanas);
  el compilador lo fija `rust-toolchain.toml`, igual que en la CI.
- **Un proceso**: `ENTRYPOINT` es el binario; sin script que lance otro proceso, sin
  supervisor. El binario prepara `/data` y abandona privilegios a `PUID:PGID`. El
  hijo de extracción PDF es el mismo binario (`current_exe`).
- **Parada ordenada** (ADR 0030 §3): `SIGTERM`/`SIGINT` → deja de aceptar, espera
  8 s (`SHUTDOWN_GRACE` en `main.rs`) a lo que esté en curso, cierra SQLite y sale
  con 0, antes del `SIGKILL` de `docker stop` (10 s). Prueba: `tests/shutdown.rs`.
- Archivos creados con `PUID`/`PGID`/`UMASK`; montajes `:ro` respetados.
- `ENV` con los valores por defecto de §4; `DISCODRILO_SHARES_DIR` y
  `DISCODRILO_DATA_DIR` no se fijan en la imagen. Solo `/data` es `VOLUME`.
- Siempre `--locked`. Con poca memoria: `--build-arg BUILD_JOBS=2`.
- Medir el tamaño de cada arquitectura (sin comprimir, con `docker export` de un contenedor creado; ADR 0030) y comparar con 30 MB
  (30 000 000 bytes); informar la cifra, no suponerla.

## CI y release

- `ci.yml` en cada push a ramas y PR (y llamada desde release): fmt, clippy
  `-D warnings`, test, lint, typecheck, tests frontend, build, contrato OpenAPI, E2E
  y job `image`: build amd64 con `load`, falla si supera 30 000 000 bytes, prueba de
  humo (`/api/v1/setup/status`, CSP en `/`, `docker stop` con código 0 en < 5 s).
- `release.yml` en tag `v*`: reutiliza la CI y después publica `linux/amd64` y
  `linux/arm64` en `ghcr.io/ezequielpl/discodrilo` (nombre calculado en minúsculas
  desde `github.repository`) con la versión; `latest` solo si el tag no lleva `-`.
- Validar los workflows con `actionlint` (imagen `rhysd/actionlint`, incluye
  shellcheck).

## README de usuario (§8.5), en español

Descripción y capturas · inicio rápido con un `docker run` · variables de entorno ·
montaje de carpetas y convivencia con Plex/Jellyfin (PUID/PGID, `:ro`) · usuarios y
permisos · papelera · MCP en Claude con la lista de herramientas · actualización y
copia de seguridad de `/data` (y aviso de que no respalda `/shares`) · acceso remoto
por Tailscale · desarrollo local · publicación de versiones · licencia MIT.

## Verificación

`docker buildx build --platform linux/amd64 -t discodrilo:local --load .` (y
`linux/arm64` con humo emulado), `docker run` con el comando de §4, comprobar `ps`
(un proceso), `docker stop` (tiempo y código de salida), `stat` de un archivo subido y los procedimientos de `tests/acceptance/`. Informa
lo no ejecutado según `discodrilo-verificar`.
