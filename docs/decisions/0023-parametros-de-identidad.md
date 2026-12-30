# 0023. Parámetros de identidad y alcance de la fase 1

- Estado: aceptada
- Fecha: 2026-12-06
- Requisitos: RF-1, RF-2, RF-3, RF-11, §6 (seguridad); precisa ADR 0010 y 0018

## Contexto
Los requisitos no fijan longitudes, formato de tokens, renovación de la sesión ni
parámetros de hash.

## Decisión
1. **Contraseña**: de 8 a 1024 caracteres, sin reglas de complejidad.
2. **Nombre de usuario**: de 1 a 64 caracteres ASCII: letras, números, `.`, `_` y
   `-`. La clave de unicidad y login es el nombre en minúsculas.
3. **Sesión**: caduca 30 días después del último uso. La renovación (base de datos
   y cookie) se hace como mucho una vez por hora.
4. **Tokens MCP**: `dsc_` + 32 bytes aleatorios en base64url. Se guarda su SHA-256.
   `last_used_at` se actualiza como mucho una vez por minuto. Nombre de 1 a 64
   caracteres.
5. **Argon2id**: parámetros OWASP (19 MiB, 2 pasadas, 1 hilo) y como máximo 2
   cálculos simultáneos. Un login con usuario inexistente también calcula un hash.
6. **Cookie `Secure`**: si la petición llega con `X-Forwarded-Proto: https` desde un
   proxy de `TRUSTED_PROXIES`. El servidor solo escucha HTTP.
7. **Alcance**: la fase 1 incluye pantallas mínimas funcionales de bienvenida,
   login, Mi cuenta y administración de usuarios. La detección de shares (solo
   nombres, solo lectura y espacio libre) se adelanta a la fase 1 porque la matriz
   de permisos la necesita.
8. **Privilegios**: el binario prepara `/data` como root y baja a `PUID:PGID`
   (crate `nix`) antes de crear el runtime de tokio. Si no arranca como root, no
   cambia de usuario.
9. **Cambio de contraseña propio**: la contraseña actual incorrecta cuenta para el
   mismo bloqueo de usuario + IP que el login (ADR 0013), para que una sesión robada
   no permita adivinarla sin límite.
10. **Errores de cuerpo JSON**: `INVALID_INPUT` con mensaje genérico en español; el
    detalle técnico solo va al registro.
11. **Varias líneas `X-Forwarded-For`** (2026-12-22): se leen todas, en orden, como
    una sola lista. Un proxy puede añadir su línea en vez de ampliar la que envió el
    cliente; leer solo la primera dejaba elegir la IP y saltarse el bloqueo del ADR
    0013. Una línea ilegible cuenta como valor no válido.
12. **Renovar solo cuando toca** (2026-12-30, precisa el punto 3): cada petición
    ejecutaba el `UPDATE` de la renovación aunque no cambiara nada, y en SQLite eso
    también pide el turno de escritura. Una lectura podía esperar a las subidas. Ahora
    se compara antes el vencimiento ya leído; el `UPDATE` conserva su condición, así que
    dos peticiones a la vez renuevan una sola vez.

## Consecuencias
Pruebas en `backend/tests/`: setup concurrente, último admin, CSRF, bloqueo,
renovación de sesión, cambio y restablecimiento de contraseña, tokens revocados y
matriz de permisos.
