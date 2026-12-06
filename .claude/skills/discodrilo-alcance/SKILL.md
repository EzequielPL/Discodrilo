---
name: discodrilo-alcance
description: Comprueba que un cambio de Discodrilo está dentro del alcance v1 antes de diseñarlo o programarlo. Úsala al empezar cualquier funcionalidad, pantalla, endpoint, herramienta MCP, dependencia o servicio nuevo, y siempre que una maqueta o petición sugiera algo no listado en docs/REQUIREMENTS.md.
---

# Control de alcance

`docs/REQUIREMENTS.md` es la única fuente normativa. `ARCHITECTURE.md`, `ROADMAP.md`,
`UI_SPECIFICATION.md`, `DESIGN_SYSTEM.md` y las maquetas son propuestas subordinadas.
Las decisiones ya aprobadas están en `docs/decisions/`.

## Pasos

1. Localiza el requisito exacto (RF-1…RF-11, §6, §7 u §8) que justifica el cambio.
   Cítalo en el plan o en el PR. Si no existe, el cambio está **fuera de alcance**.
2. Revisa `docs/decisions/` por si ya hay una decisión que lo cubra o lo prohíba.
3. Comprueba la lista de exclusiones de abajo.
4. Si hay ambigüedad, no la resuelvas en silencio: presenta opciones con una
   recomendación y espera aprobación. Una vez aprobada, regístrala con
   `discodrilo-registrar-decision`.
5. Antes de implementar algo no trivial, presenta plan, riesgos y decisiones abiertas.

## Fuera de alcance v1 (no implementar sin aprobación explícita)

- SMB/Samba, WebDAV, montaje como unidad de red.
- HTTPS propio, enlaces públicos, registro abierto, exposición a internet.
- Vídeo/audio, miniaturas, transcodificación.
- Cuotas, sincronización de escritorio.
- Grupos, lockers, compartición entre usuarios, favoritos, recientes, 2FA,
  correo, avatares, versionado de archivos (aparecen en las maquetas Clean: ignorarlos).
- Herramientas MCP de administración o distintas de las diez de RF-11.
- Índice o catálogo de archivos en SQLite, watchers, OCR.
- Servicios auxiliares, segundo proceso, supervisor, `docker compose` obligatorio.

## Restricciones que no se negocian

- Stack: Rust (axum, tokio, tower-http, sqlx/SQLite, argon2, rmcp, rust-embed, musl);
  React + Vite + TypeScript + Tailwind.
- Una imagen, un contenedor, un proceso, un puerto.
- Autorización solo en backend, compartida por REST y MCP; denegar por defecto.
- Montajes `:ro` son de solo lectura incluso para admin.
- No exponer secretos, hashes ni rutas absolutas del host.
- El prototipo HTML es referencia visual, nunca código a copiar.
