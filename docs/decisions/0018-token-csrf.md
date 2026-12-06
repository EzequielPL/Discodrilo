# 0018. Token CSRF por sesión

- Estado: aceptada
- Fecha: 2026-12-05
- Requisitos: §6 (CSRF por cabecera), RF-2

## Contexto
Si solo se guarda el hash del token CSRF, el servidor no puede devolverlo tras
recargar la página, porque la cookie de sesión es `HttpOnly`.

## Decisión
- Cada sesión tiene un token CSRF aleatorio guardado **en claro** en
  `sessions.csrf_token`. No autentica por sí solo: sin la cookie de sesión no sirve.
- `GET /me` lo devuelve; el frontend lo envía en la cabecera `X-CSRF-Token` en toda
  mutación autenticada por cookie.
- Setup y login, que aún no tienen sesión, exigen la misma cabecera con cualquier
  valor no vacío y validan `Origin`/`Sec-Fetch-Site` contra el propio host.
- Las peticiones con `Authorization: Bearer` (MCP) no usan CSRF.

## Consecuencias
Comparación en tiempo constante. Pruebas: mutación sin cabecera → 403; cabecera de
otra sesión → 403.
