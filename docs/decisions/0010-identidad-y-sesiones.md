# 0010. Identidad y sesiones

- Estado: aceptada
- Fecha: 2026-12-05
- Requisitos: RF-1, RF-2, RF-3, RF-11

## Decisión
- Primer arranque: las páginas web redirigen a la bienvenida; assets y setup quedan
  disponibles; REST, tus y MCP devuelven `SETUP_REQUIRED`. La creación del primer
  admin es transaccional (dos peticiones simultáneas no crean dos).
- Nombre de usuario: se conserva el visible y se usa una clave normalizada sin
  mayúsculas para unicidad y login. Las contraseñas no se normalizan.
- Cambiar la contraseña cierra las demás sesiones y conserva los tokens MCP; se
  revocan explícitamente en «Mi cuenta». Borrar un usuario revoca sesiones y tokens.
- Bloqueo de login: ver ADR 0013. Restablecimiento por el admin: ver ADR 0015.

## Consecuencias
Pruebas de setup concurrente, bloqueo y cambio de contraseña en la fase 1.
