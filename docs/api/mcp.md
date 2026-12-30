# Contrato MCP

Requisito: RF-11.

- Endpoint `/mcp`, mismo binario, proceso y puerto; transporte Streamable HTTP (`rmcp`
  3.11) **sin estado**: sin sesiones (`Mcp-Session-Id`) y con respuestas
  `application/json` (sin SSE). Solo `POST`; `GET` y `DELETE` → 405.
- `Authorization: Bearer <token>` en cada petición. Tokens personales creados en
  «Mi cuenta», mostrados una vez, guardados con hash, con `last_used_at` (se
  actualiza como mucho una vez por minuto). La cookie de sesión nunca vale.
- Cada llamada usa los permisos **actuales** del dueño del token y los mismos
  servicios de dominio que REST: retirar un permiso o revocar el token surte efecto
  en la siguiente llamada.
- Errores de herramienta: resultado con `isError: true` y en el texto
  `{"code","message"}` con el mismo `ErrorCode` y mensaje que REST
  (`docs/api/openapi.yaml`). Argumentos que no encajan con el esquema de entrada
  (falta un campo, sobra uno o el tipo no coincide) → `INVALID_INPUT` del mismo modo.
  Una herramienta inexistente es un error JSON-RPC.
- Sin herramientas de administración, purga, gestión de tokens ni acceso al host;
  sin prompts, recursos ni notificaciones.

## Acceso (antes de rmcp)

| Caso | Respuesta HTTP |
|---|---|
| `Origin` presente y distinto del host (o de `X-Forwarded-Host` si llega de un proxy de `TRUSTED_PROXIES`) | 403 `FORBIDDEN` |
| Sin usuarios todavía | 409 `SETUP_REQUIRED` |
| Sin `Authorization: Bearer`, token desconocido o revocado | 401 `UNAUTHENTICATED` con `WWW-Authenticate: Bearer realm="discodrilo"` |
| `Content-Length` de más de 16 MiB | 413 `PAYLOAD_TOO_LARGE` |
| Ya hay 8 peticiones `/mcp` en curso y no se libera un turno en 5 s | 503 `SERVER_BUSY` con `Retry-After: 5` (reintentable) |

Los cuerpos son el error común de REST. Los tokens fallidos no se bloquean
(256 bits aleatorios): se registran en el log con la IP, nunca el token. **Todas**
las respuestas de `/mcp`, también estos rechazos, llevan `Cache-Control: no-store`.
Límite del cuerpo HTTP: 16 MiB, para admitir 10 MB codificados en base64 (≈ 14 MB)
más el sobre JSON-RPC. El límite de 8 peticiones simultáneas es de todo el servidor
y solo cuenta las ya autenticadas.

Errores que genera rmcp antes de las herramientas, en **texto plano** (no el error
común): 406 si `Accept` no admite `application/json` y `text/event-stream`, 415 si
`Content-Type` no es `application/json` y 413 si un cuerpo *chunked* (sin
`Content-Length`) supera 16 MiB. Sin lotes JSON-RPC (*batch*), como en MCP
2025-06-18. `Host` no se restringe: solo vale el Bearer.

Sin OAuth: `/.well-known/*` (`oauth-protected-resource`, `oauth-authorization-server`,
`openid-configuration`…), `/register`, `/authorize` y `/token` responden 404
`NOT_FOUND` con el error común.

## Herramientas

`1 MB` = 1 048 576 bytes y `10 MB` = 10 485 760 bytes. Las rutas son relativas al
share, separadas por `/`; `""` es la raíz.

| Herramienta | Entrada | Resultado |
|---|---|---|
| `list_shares` | `{}` | Como `GET /shares`: `{shares: [{id, name, kind: disk \| folder, access, read_only, free_bytes, total_bytes, low_space, disk, inside: {share_id, path} \| null}]}`. |
| `list_dir` | `{share_id, path?, sort?, order?, limit?, cursor?}` (`limit` es un entero) | Como `GET /shares/{id}/entries`: `{path, entries, next_cursor, total, folders}`. |
| `search` | `{share_id, query}` | Como `GET /shares/{id}/search`, siempre desde la raíz: `{query, results (máx. 200), truncated, limit_reason: count \| timeout \| null}`. |
| `get_info` | `{share_id, path?}` | Como `GET /shares/{id}/info`: la entrada. |
| `read_file` | `{share_id, path}` | Texto plano (no JSON), siempre en UTF-8: el contenido o el texto extraído del PDF. Si se cortó, un segundo bloque de texto lo avisa. |
| `create_folder` | `{share_id, parent_path?, name}` | Como `POST /shares/{id}/folders`: la entrada creada. |
| `rename` | `{share_id, path, new_name}` | Como `POST /shares/{id}/rename`: la entrada con su ruta nueva. |
| `move` | `{share_id, path, destination_path}` | `destination_path` es la **carpeta** destino (como en REST), dentro del mismo share. `{path, new_path}`. |
| `delete` | `{share_id, path}` | `{path, entry_id}` (entrada de la papelera). Nunca borra definitivamente. |
| `write_file` | `{share_id, path, content, encoding?: "utf8" \| "base64", overwrite?: false}` | `{path, bytes_written}`. |

Todas salvo `read_file` devuelven el JSON como texto y como `structuredContent`, y
declaran `outputSchema`. Las de lectura llevan `readOnlyHint: true`.

### `read_file`

- Abre el archivo sin seguir symlinks fuera del share, como la descarga.
- Archivo de más de 1 MB → `PAYLOAD_TOO_LARGE`.
- PDF = firma `%PDF-` al principio del contenido (no la extensión). La extracción
  corre en un **subproceso** efímero del mismo binario: como mucho 10 s,
  512 MiB de memoria y 10 s de CPU en Linux, y una sola extracción a la vez en todo
  el servidor (las demás esperan turno). Un PDF que agota el tiempo o la memoria, o
  que hace fallar al extractor, responde `UNSUPPORTED_FILE_TYPE` «No se pudo extraer
  el texto del PDF.» sin afectar al servidor. El texto extraído se **trunca** a 1 MB
  y se avisa; no es un error.
- Texto = UTF-16 con BOM, UTF-8 o, si no es UTF-8 válido, Windows-1252. Se devuelve en
  UTF-8 y sin BOM. Lo que lleva bytes NUL (salvo UTF-16), caracteres de control en una
  codificación antigua o UTF-8 dañado se considera binario (ADR 0028 §18).
- Si al pasarlo a UTF-8 supera 1 MB, se **trunca** y se avisa, como un PDF.

### `write_file`

- Requiere `editar` y un share escribible. 10 MB decodificados como máximo.
- `base64` estándar; se ignoran espacios y saltos de línea intermedios (MIME).
- La carpeta padre debe existir; no se crean padres, ni aunque desaparezca durante
  la escritura (→ `NOT_FOUND`).
- Nombres excluidos (`.DS_Store`, `Thumbs.db`, `desktop.ini`, `._*`) u ocultos en
  cualquier componente → `INVALID_INPUT` (en las demás herramientas un componente
  oculto responde `NOT_FOUND`, como en REST). El nombre final sigue las reglas de un
  nombre nuevo.
- Staging en `.discodrilo/uploads`, `fsync` y `rename` atómico. Sin `overwrite`,
  publicación sin reemplazo; con `overwrite: true`, solo se reemplaza un archivo
  regular.

## Errores específicos

| Caso | Código |
|---|---|
| Share sin acceso | `FORBIDDEN`; id inexistente → `NOT_FOUND` |
| Escritura en un share sin `editar` | `FORBIDDEN`; montaje `ro` (también admin) → `SHARE_READ_ONLY` |
| PDF cifrado (también solo con contraseña de propietario), sin texto extraíble (sin OCR), dañado, o cuya extracción falla, agota el tiempo o la memoria; binario | `UNSUPPORTED_FILE_TYPE`, con mensaje que distingue el caso |
| Archivo de más de 1 MB en `read_file`; más de 10 MB decodificados en `write_file` | `PAYLOAD_TOO_LARGE` |
| `write_file` sobre un archivo existente sin `overwrite: true`; sobre una carpeta o symlink aunque haya `overwrite` | `CONFLICT` |
| `rename`, `move` o `delete` de una carpeta que también se comparte por separado, o que contiene una | `CONFLICT` |
| `write_file` con la carpeta padre inexistente | `NOT_FOUND` |
| `write_file` con base64 inválido, nombre excluido u oculto | `INVALID_INPUT` |
| Nombre nuevo con `\`, `/` o `.` inicial | `INVALID_INPUT` |

## Configuración en clientes

Siempre bajo HTTPS o Tailscale. Con una URL `http://` que no sea
`localhost` (p. ej. la IP de Tailscale), `mcp-remote` exige además `--allow-http`. Guía completa en el
[README](../../README.md#servidor-mcp).

- Claude Code: `claude mcp add --transport http discodrilo https://archivos.casa/mcp
  --header "Authorization: Bearer dsc_…"`.
- Claude Desktop y clientes sin cabeceras propias: `mcp-remote` con
  `--header "Authorization:${DISCODRILO_AUTH}"` (`DISCODRILO_AUTH=Bearer dsc_…` en
  `env`) y `--no-oauth`.
