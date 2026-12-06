# 0013. Bloqueo de login por usuario + IP

- Estado: aceptada
- Fecha: 2026-12-05
- Requisitos: §6 (5 intentos fallidos por usuario/IP, bloqueo de 1 minuto), RF-2
- Precisa: ADR 0010

## Contexto
Contar solo por usuario permitiría a cualquiera bloquear al admin desde otra IP.

## Decisión
- La clave del contador es la pareja (clave normalizada del usuario, IP del cliente).
- 5 fallos seguidos bloquean esa pareja 1 minuto; un login correcto la reinicia.
- La IP es la del socket, o la de `X-Forwarded-For` solo si la petición viene de un
  proxy de `TRUSTED_PROXIES`.
- Los contadores viven en memoria (un proceso); se pierden al reiniciar. Memoria
  acotada: las entradas caducadas se eliminan.
- La respuesta de bloqueo es `429 LOGIN_LOCKED` con `Retry-After`, sin revelar si el
  usuario existe.

## Consecuencias
Sin tabla en SQLite. Pruebas: 5 fallos bloquean, la misma cuenta desde otra IP sigue
funcionando, caducidad de 1 minuto y cabecera de proxy no confiable ignorada.
