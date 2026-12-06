# 0015. Restablecimiento de contraseña por el admin

- Estado: aceptada
- Fecha: 2026-12-05
- Requisitos: RF-3, RF-11
- Precisa: ADR 0010

## Decisión
Cuando un admin restablece la contraseña de un usuario, se cierran **todas** las
sesiones web de ese usuario. Sus tokens MCP se conservan; el usuario los revoca en
«Mi cuenta».

## Consecuencias
Prueba: tras el restablecimiento las sesiones previas devuelven 401 y un token MCP
previo sigue funcionando.
