---
name: discodrilo-backend-dominio
description: Guía para añadir o modificar lógica de dominio en el backend Rust de Discodrilo (servicios de archivos, subidas tus, papelera, búsqueda, previsualización, usuarios) y exponerla por REST. Úsala al crear un endpoint en /api/v1, un servicio en backend/src/<dominio>/ o al tocar la capa de errores.
---

# Backend: dominio y endpoints REST

Arquitectura en capas (ver `docs/ARCHITECTURE.md` y `docs/decisions/`):

```
api/ (REST, axum)  ─┐
mcp/ (rmcp)        ─┴─> servicio de dominio ─> permissions ─> filesystem / db
```

## Reglas

1. **La lógica vive en el módulo de dominio**, no en el handler. `api/` y `mcp/`
   solo traducen entrada y salida; ambos llaman al mismo servicio.
2. **Autorización dentro del servicio**: cada operación recibe el `Principal` y
   pide la capacidad a `permissions` antes de tocar disco o DB. Nunca supongas
   que el handler ya lo comprobó.
3. **Rutas**: todo `path` de entrada es relativo al share y pasa por
   `filesystem` (skill `discodrilo-rutas-seguras`). Nunca construyas una ruta
   con `PathBuf::join` sobre entrada del usuario fuera de ese módulo.
4. **Errores**: usa los `error::ErrorCode` existentes. Si necesitas uno nuevo,
   añádelo en `backend/src/error.rs` con su `StatusCode`, documéntalo en
   `docs/api/openapi.yaml` y úsalo igual en MCP. Mensajes en español, sin rutas
   del host ni detalles internos.
5. **Bloqueante fuera del executor**: E/S síncrona de disco, recorridos de
   directorio y argon2 van en `tokio::task::spawn_blocking` (o equivalente con
   concurrencia acotada); la extracción de PDF, en un subproceso (ADR 0029).
6. **Streaming**: subidas, descargas y ZIP nunca cargan el archivo en memoria.
   Respeta `Range`, contrapresión y límites.
7. **SQLite ≠ disco**: no hay transacción común. Persiste un estado intermedio
   (`receiving/committing`, `deleting/trashed/restoring`…) antes del cambio en disco
   y deja que `maintenance` reconcilie tras un fallo. Nunca mantengas una
   transacción abierta durante una transferencia larga.
8. **Contrato primero**: actualiza `docs/api/openapi.yaml` en el mismo cambio que
   el endpoint. Convenciones: prefijo `/api/v1`, JSON, rutas con `/` y raíz `""`,
   fechas RFC 3339 UTC, tamaños en bytes, ids opacos, listados paginados.
9. **CSRF**: toda mutación autenticada por cookie exige la cabecera `X-CSRF-Token`
   (ADR 0018). Las descargas grandes nunca se piden por `POST` + `fetch`: se usa un
   `GET` navegable (ADR 0019).

## Pruebas obligatorias por endpoint

- Unitarias del servicio en el propio módulo (`#[cfg(test)]`).
- Integración en `backend/tests/` con al menos: sin sesión (401), share sin acceso
  (403), `ver` intentando mutar (403), montaje `ro`, ruta manipulada y caso feliz.
- Si la operación también existe en MCP, prueba de paridad en `backend/tests/mcp.rs`.

Termina ejecutando `discodrilo-verificar`.
