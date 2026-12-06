# Discodrilo — instrucciones para agentes

Leer docs/REQUIREMENTS.md completo antes de modificar código. Es la fuente normativa; los demás documentos son propuestas. Las decisiones aprobadas están en docs/decisions/. Modelo original: permisos administrados por admin sobre montajes reales; sin lockers, grupos ni compartición autónoma. No añadir servicios auxiliares ni ampliar v1 sin aprobación. Rust/axum/tokio, SQLite, React/Vite/TS/Tailwind, MCP Streamable HTTP, un proceso y una imagen. Reutilizar autorización entre REST y MCP; denegar por defecto, respetar montajes ro incluso para admin. No confiar en validación frontend. No exponer secretos ni rutas del host. Antes de implementar, presentar plan, riesgos y decisiones abiertas. Ejecutar pruebas y reportar las no ejecutadas. El HTML es demostración, no código de producción. Forest es la variante solicitada para este paquete; Clean sigue disponible como alternativa previamente elegida.

## Estructura

| Ruta | Contenido |
|---|---|
| `backend/` | Crate Rust `discodrilo` (biblioteca + binario). Un módulo por dominio en `src/`; migraciones en `migrations/`; integración en `tests/`. |
| `frontend/` | SPA React. `src/app` arranque, `src/features/<dominio>` pantallas, `src/components/ui` primitivas, `src/styles` tokens. |
| `docs/` | Requisitos, arquitectura, diseño, `api/` (OpenAPI y MCP), `decisions/` (ADR), `TESTING.md`, `mockups/`. |
| `tests/` | `e2e/` (Playwright) y `acceptance/` (procedimientos de §9). |
| `.github/workflows/` | `ci.yml` (push/PR) y `release.yml` (tag `v*` → GHCR). |

## Skills del proyecto (`.claude/skills/`)

| Skill | Cuándo |
|---|---|
| `discodrilo-alcance` | Antes de cualquier funcionalidad, dependencia o pantalla nueva |
| `discodrilo-backend-dominio` | Servicios de dominio y endpoints REST |
| `discodrilo-rutas-seguras` | Todo lo que toque `/shares` |
| `discodrilo-permisos` | Autorización, usuarios y matriz de permisos |
| `discodrilo-migracion-sqlite` | Cambios de esquema |
| `discodrilo-herramienta-mcp` | Servidor MCP y tokens |
| `discodrilo-pantalla-ui` | Frontend |
| `discodrilo-empaquetado` | Dockerfile, CI/release y README de usuario |
| `discodrilo-verificar` | Al terminar cualquier cambio |
| `discodrilo-registrar-decision` | Cuando se aprueba una decisión |
