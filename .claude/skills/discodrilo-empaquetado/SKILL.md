---
name: discodrilo-empaquetado
description: Checklist de empaquetado, publicación y README final de Discodrilo (Dockerfile multi-stage musl, imagen multiarquitectura < 30 MB, PUID/PGID/UMASK, un proceso, release en GHCR, README en español de §8.5). Úsala al tocar Dockerfile, .github/workflows, dependencias que afecten al binario, o al escribir el README de usuario.
---

# Empaquetado y publicación

Requisitos: §3, §4, §6 (imagen, permisos en disco), §8. Decisiones: ADR 0002, 0012, 0017.

## Imagen

- Multi-stage: frontend → binario musl con `rust-embed` → `alpine`. Las etapas de
  build usan `--platform=$BUILDPLATFORM` y compilan en cruzado con `cargo zigbuild`;
  la etapa final no ejecuta `RUN` (evita emulación en arm64).
- **Un proceso**: `ENTRYPOINT` es el binario; sin script que lance otro proceso, sin
  supervisor. El binario prepara `/data` y abandona privilegios a `PUID:PGID`.
- Archivos creados con `PUID`/`PGID`/`UMASK`; montajes `:ro` respetados.
- `DISCODRILO_SHARES_DIR` y `DISCODRILO_DATA_DIR` no se fijan en la imagen.
- Con `Cargo.lock` presente, compilar siempre con `--locked`.
- Medir el tamaño de cada arquitectura (`docker image ls`) y comparar con 30 MB;
  informar la cifra, no suponerla.

## CI y release

- `ci.yml` en cada push y PR: fmt, clippy `-D warnings`, test, lint, typecheck, tests
  frontend, build, contrato OpenAPI y build de imagen.
- `release.yml` en tag `v*`: reutiliza la CI y después publica `linux/amd64` y
  `linux/arm64` en `ghcr.io/<owner>/<repo>` con la versión; `latest` solo si el tag
  no es prerelease.

## README de usuario (§8.5), en español

Descripción y capturas · inicio rápido con un `docker run` · variables de entorno ·
montaje de carpetas y convivencia con Plex/Jellyfin (PUID/PGID, `:ro`) · usuarios y
permisos · papelera · MCP en Claude con la lista de herramientas · actualización y
copia de seguridad de `/data` (y aviso de que no respalda `/shares`) · acceso remoto
por Tailscale · desarrollo local · publicación de versiones · licencia MIT.

## Verificación

`docker build`, `docker run` con el comando de §4, comprobar `ps` (un proceso),
`stat` de un archivo subido y los procedimientos de `tests/acceptance/`. Informa
lo no ejecutado según `discodrilo-verificar`.
