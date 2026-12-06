# 0014. Share sin acceso responde 403

- Estado: aceptada
- Fecha: 2026-12-05
- Requisitos: RF-3

## Decisión
- Un share sin permiso no aparece en `GET /shares` ni en `list_shares` (RF-3).
- El acceso directo a un share existente sin permiso responde `403 FORBIDDEN`.
- Un id de share inexistente responde `404 NOT_FOUND`.
- Mismo comportamiento en REST y MCP.

## Consecuencias
Se acepta que un usuario pueda deducir que existe un id de share. Pruebas de
integración: sin acceso → 403 en cada endpoint de `/shares/{id}/…` y en cada
herramienta MCP; id inexistente → 404.
