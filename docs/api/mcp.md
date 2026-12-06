# Contrato MCP

Requisito: RF-11. Decisiones: ADR 0003 y 0009.

- Endpoint `/mcp`, mismo binario, proceso y puerto; transporte Streamable HTTP (`rmcp`).
- `Authorization: Bearer <token>` en cada petición. Tokens personales creados en
  «Mi cuenta», mostrados una vez, guardados con hash, con `last_used_at`.
- Cada llamada usa los permisos **actuales** del dueño del token y los mismos
  servicios de dominio que REST.
- Errores de herramienta: `isError: true` con el `ErrorCode` de REST
  (`docs/api/openapi.yaml`). Los errores de autenticación o protocolo se resuelven
  en su capa.
- Sin herramientas de administración, purga, gestión de tokens ni acceso al host.

| Herramienta | Entrada | Resultado |
|---|---|---|
| `list_shares` | `{}` | Shares autorizados con permiso, solo lectura y disponibilidad. |
| `list_dir` | `{share_id, path, sort?, order?, limit?, cursor?}` | Entradas paginadas y `next_cursor`. |
| `search` | `{share_id, query}` | Resultados (máx. 200), `truncated`, `limit_reason: count \| timeout`. |
| `get_info` | `{share_id, path}` | Metadatos del elemento. |
| `read_file` | `{share_id, path}` | Texto UTF-8 o texto extraído de PDF; 1 MB de entrada y de salida. |
| `create_folder` | `{share_id, parent_path, name}` | Ruta creada. |
| `rename` | `{share_id, path, new_name}` | Ruta resultante. |
| `move` | `{share_id, path, destination_path}` | `destination_path` es la **carpeta** destino (como en REST); devuelve la ruta resultante, dentro del mismo share. |
| `delete` | `{share_id, path}` | Id de la entrada de papelera. Nunca borra definitivamente. |
| `write_file` | `{share_id, path, content, encoding?: "utf8" \| "base64", overwrite?: false}` | Ruta y bytes escritos; 10 MB decodificados; error si existe salvo `overwrite: true`. |

Errores específicos:

| Caso | Código |
|---|---|
| Share sin acceso | `FORBIDDEN` (ADR 0014) |
| PDF cifrado o sin texto extraíble (sin OCR), binario no compatible | `UNSUPPORTED_FILE_TYPE`, con mensaje que distingue el caso |
| Archivo o texto de más de 1 MB en `read_file`; más de 10 MB en `write_file` | `PAYLOAD_TOO_LARGE` |
| `write_file` sobre un archivo existente sin `overwrite: true` | `CONFLICT` |
| Nombre nuevo con `\`, `/` o `.` inicial | `INVALID_INPUT` (ADR 0016) |

Límite del cuerpo HTTP en `/mcp`: 16 MiB, para admitir 10 MB codificados en base64
(≈ 13,4 MB) más el sobre JSON-RPC.

## Configuración en Claude

Se documentará en el README en la fase 6.
