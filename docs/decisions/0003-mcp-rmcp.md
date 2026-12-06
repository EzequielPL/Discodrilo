# 0003. MCP con rmcp

- Estado: aceptada
- Fecha: 2026-12-05
- Requisitos: RF-11, §3

## Decisión
SDK oficial `rmcp` con transporte Streamable HTTP montado en `/mcp` dentro del mismo
router axum. Autenticación Bearer por petición. Las herramientas llaman a los mismos
servicios de dominio que REST. Contrato en `docs/api/mcp.md`.

## Consecuencias
Una sesión MCP abierta no conserva permisos revocados. Pruebas con un cliente MCP
real y de paridad con REST en la fase 6.
