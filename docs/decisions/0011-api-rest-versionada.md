# 0011. API REST versionada

- Estado: aceptada
- Fecha: 2026-12-05
- Requisitos: §10 (formato de la API)

## Decisión
API bajo `/api/v1`, JSON salvo transferencias, error común
`{ "error": { "code", "message", "request_id" } }` con los códigos de
`backend/src/error.rs`, compartidos con MCP. Contrato en `docs/api/openapi.yaml`,
actualizado en el mismo cambio que cada endpoint.

## Consecuencias
Las operaciones múltiples devuelven resultado por elemento, sin atomicidad entre
archivos.
