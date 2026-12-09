# Discodrilo

Gestor de archivos autoalojado para carpetas reales del host, con permisos y MCP.
En desarrollo: el repositorio contiene la estructura base, la documentación y el
prototipo; todavía no es una aplicación desplegable.

El README completo en español (inicio rápido, variables, Plex/Jellyfin, MCP,
Tailscale, copias de seguridad) se escribe en la fase 7.

## Estructura

```
backend/      Rust (axum, tokio, sqlx) — API REST, MCP y SPA embebida en un binario
frontend/     React + Vite + TypeScript + Tailwind
docs/         Requisitos, arquitectura, contratos (api/), decisiones (decisions/)
tests/        End-to-end y procedimientos de aceptación
.github/      CI y publicación en GHCR
```

## Desarrollo local

Requisitos: Rust estable (ver `rust-toolchain.toml`), Node 22.

El backend embebe `frontend/dist` al compilar: genera el frontend antes
(`cd frontend && npm install && npm run build`) o crea un `frontend/dist/index.html`
vacío, como hace la CI.

```bash
# Backend (variables solo de desarrollo, ADR 0017)
cargo test --workspace
mkdir -p dev-data/shares/demo dev-data/data
DISCODRILO_SHARES_DIR=./dev-data/shares DISCODRILO_DATA_DIR=./dev-data/data \
  cargo run -p discodrilo

# Frontend (reenvía /api y /mcp a :8080)
cd frontend
npm install
npm run dev
```

Pruebas end-to-end (Playwright, solo Chromium, contra el binario real): compila
antes el frontend (`npm run build`) y el backend (`cargo build -p discodrilo`) y
ejecuta `cd tests/e2e && npm ci && npx playwright install chromium && npm test`.
Detalles en [`tests/e2e/README.md`](tests/e2e/README.md).

## Detrás de un proxy inverso

Pon la IP del proxy en `TRUSTED_PROXIES`. Solo de esas IPs se aceptan
`X-Forwarded-For` (IP del cliente para el bloqueo de login), `X-Forwarded-Proto`
(cookie `Secure` bajo HTTPS) y `X-Forwarded-Host` (comprobación de origen del login).
El proxy debe enviar las tres.

## Documentación

- [Requisitos](docs/REQUIREMENTS.md) — fuente normativa
- [Decisiones aprobadas](docs/decisions/README.md)
- [Arquitectura](docs/ARCHITECTURE.md) · [Roadmap](docs/ROADMAP.md)
- [API REST](docs/api/openapi.yaml) · [MCP](docs/api/mcp.md)
- [Sistema visual](docs/DESIGN_SYSTEM.md) · [Pantallas](docs/UI_SPECIFICATION.md)
- [Pruebas](docs/TESTING.md)
- Prototipo: abrir `docs/mockups/prototype.html` en el navegador (sin servidor)

## Licencia

[MIT](LICENSE)
