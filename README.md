# Discodrilo

Gestor de archivos autoalojado para carpetas reales del host, con permisos y MCP.
En desarrollo: el repositorio contiene la estructura base, la documentación y el
prototipo; todavía no es una aplicación desplegable.

El README completo en español (inicio rápido, variables, Plex/Jellyfin,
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

## Servidor MCP

Discodrilo incluye un servidor [MCP](https://modelcontextprotocol.io) en `/mcp`
(mismo proceso y puerto) para que un asistente como Claude lea y gestione tus
archivos con **tus** permisos.

**Token.** En «Mi cuenta» → tokens, crea uno (`dsc_…`). Se muestra **una sola
vez**: cópialo entonces. Revócalo desde la misma pantalla cuando ya no lo uses.

**Permisos.** Cada llamada se ejecuta con los permisos actuales del usuario dueño
del token, igual que en la web: quien tiene `ver` no puede modificar nada y los
montajes `ro` son de solo lectura también para el admin. Retirar un permiso o
revocar el token surte efecto en la siguiente llamada. No hay herramientas de
administración.

**Conexión.** URL `https://<tu-host>/mcp`. Úsala siempre bajo HTTPS (proxy
inverso) o dentro de Tailscale: el token viaja en cada petición y **no** debe
cruzar Internet por HTTP plano.

Claude Code:

```bash
claude mcp add --transport http discodrilo https://<tu-host>/mcp \
  --header "Authorization: Bearer <token>"
claude mcp list   # debe mostrar «discodrilo … ✔ Connected»
```

Claude Desktop y clientes que no permiten cabeceras propias, con
[`mcp-remote`](https://www.npmjs.com/package/mcp-remote) (requiere Node) en
`claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "discodrilo": {
      "command": "npx",
      "args": [
        "-y", "mcp-remote", "https://<tu-host>/mcp",
        "--header", "Authorization:${DISCODRILO_AUTH}",
        "--no-oauth"
      ],
      "env": { "DISCODRILO_AUTH": "Bearer <token>" }
    }
  }
}
```

Sin espacios en `Authorization:${DISCODRILO_AUTH}`: Claude Desktop en Windows no
escapa los espacios de `args`, por eso el `Bearer <token>` va en `env`.
`--no-oauth` evita que `mcp-remote` intente un inicio de sesión OAuth en el
navegador si el token falla (Discodrilo no usa OAuth). Lo recomendado es una URL
`https://`; si conectas por `http://` a algo que no sea `localhost` (por ejemplo,
la IP o el nombre de Tailscale), `mcp-remote` la rechaza salvo que añadas
`"--allow-http"` a `args`.

**Herramientas.** Las rutas son relativas al share (`""` es la raíz).

| Herramienta | Qué hace |
|---|---|
| `list_shares` | Carpetas compartidas a las que tienes acceso y tu nivel (`view`/`edit`). |
| `list_dir` | Contenido de una carpeta, paginado y ordenable. |
| `search` | Busca por nombre dentro de un share (hasta 200 resultados). |
| `get_info` | Metadatos de un archivo o carpeta. |
| `read_file` | Texto UTF-8 o texto extraído de un PDF (sin OCR); archivos de hasta 1 MB. |
| `create_folder` | Crea una carpeta. |
| `rename` | Renombra un archivo o carpeta. |
| `move` | Mueve a otra carpeta del mismo share. |
| `delete` | Envía a la papelera (restaurable 30 días); nunca borra definitivamente. |
| `write_file` | Crea un archivo (texto o base64) de hasta 10 MB; reemplaza solo con `overwrite: true`. |

Las de escritura requieren `editar`. Detalles y errores en
[`docs/api/mcp.md`](docs/api/mcp.md).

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
