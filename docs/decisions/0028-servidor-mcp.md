# 0028. Servidor MCP

- Estado: aceptada
- Fecha: 2026-12-08
- Requisitos: RF-11, §6, §9; precisa ADR 0003, 0009, 0014, 0022 y `docs/api/mcp.md`

## Decisión
1. **Sin estado**: Streamable HTTP de `rmcp` en modo sin sesiones y con respuestas
   JSON (sin SSE). Cada petición se autentica sola con `Authorization: Bearer`; una
   revocación de token o de permiso surte efecto en la siguiente llamada.
2. **Origin**: si la petición trae `Origin` y no coincide con el host (incluido
   `X-Forwarded-Host` del proxy de confianza), 403. `/mcp` nunca acepta la cookie
   de sesión, solo Bearer; no requiere CSRF. Cuerpo máximo 16 MiB.
3. **`read_file`**: texto = UTF-8 válido (con o sin BOM) y sin bytes NUL; PDF = firma
   `%PDF-` en el contenido (no la extensión), extraído en un subproceso (ADR 0029); lo
   demás → `UNSUPPORTED_FILE_TYPE` («archivo binario»). Otras codificaciones, en §18.
   1 MB de entrada y de salida (ADR 0009).
4. **`write_file`**: la carpeta padre debe existir (`NOT_FOUND`); nombres excluidos u
   ocultos → `INVALID_INPUT` (como las subidas, ADR 0026); staging en
   `.discodrilo/uploads` y `rename` atómico; `overwrite: true` solo reemplaza un
   archivo regular (carpeta o symlink → `CONFLICT`).
5. **Resultados**: el mismo JSON que REST, como contenido de texto y como
   `structuredContent` con `outputSchema`.
6. **Límites compartidos con REST**: búsqueda con los mismos 4 huecos; extracción PDF
   con el semáforo de 1. Los tokens fallidos no se bloquean (256 bits aleatorios);
   se registran en el log.
7. **Guía del cliente** en el README: Claude Code con `claude mcp add --transport
   http … --header "Authorization: Bearer …"`; Claude Desktop y clientes sin
   cabeceras propias con `mcp-remote`; siempre bajo HTTPS o Tailscale.
8. **Pruebas** con el cliente de `rmcp` (dependencia de desarrollo) y comprobación
   manual con el MCP Inspector oficial contra el binario.

## Precisiones tras la auditoría (2026-12-09)
9. **`no-store` siempre**: todas las respuestas de `/mcp` llevan `Cache-Control:
   no-store`, también los rechazos del middleware (401 con su `WWW-Authenticate`,
   403 por `Origin`, 409 `SETUP_REQUIRED`, 413, 503) y los errores de rmcp.
10. **Descubrimiento OAuth → 404**: `/.well-known/*` (p. ej.
    `oauth-protected-resource`, `oauth-protected-resource/mcp`,
    `oauth-authorization-server`, `openid-configuration`), `/register`,
    `/authorize` y `/token` responden 404 `NOT_FOUND` con el error JSON común, no la
    SPA con 200: los clientes MCP que los prueban entienden así que no hay OAuth.
11. **Concurrencia de `/mcp`**: como mucho **8** peticiones atendidas a la vez en
    todo el servidor (`mcp::MAX_CONCURRENT_REQUESTS`), tras autenticar. La que no
    encuentra turno espera hasta **5 s**; después, 503 `SERVER_BUSY` (código nuevo,
    reintentable) con `Retry-After: 5`.
12. **Base64 MIME**: `write_file` con `encoding: "base64"` ignora espacios y saltos
    de línea intermedios. La cota previa a decodificar se mantiene (el doble del
    base64 de 10 MB antes de quitarlos; el base64 de 10 MB después).
13. **`write_file` no recrea padres**: la publicación usa una variante del staging
    que no crea carpetas; si la carpeta padre desaparece entre la comprobación y el
    `rename` → `NOT_FOUND`. Las subidas tus siguen creando los padres (ADR 0026).
14. **Log**: el filtro por defecto (sin `RUST_LOG`) es `info,rmcp=warn`.
15. **`Host` no se restringe**: rmcp tiene su comprobación de `Host` desactivada y
    no se sustituye; solo vale el Bearer, así que un DNS rebinding no consigue
    nada (el navegador no tiene el token). `Origin` se sigue comprobando (§2).
16. **Errores propios de rmcp**: los 406 (`Accept`), 415 (`Content-Type`) y 413 de un
    cuerpo *chunked* sin `Content-Length` los genera rmcp en texto plano, no con el
    error JSON común; se aceptan así. Sin lotes JSON-RPC (*batch*), como en MCP
    2025-06-18.
17. **Extracción PDF**: en un subproceso del mismo binario con límites, tiempo
    máximo y de uno en uno (ADR 0029, sustituye las defensas 1 y 2 del ADR 0022).
18. **`read_file` lee los textos de Windows** (2026-12-30, cambia §3): un CSV guardado
    por Excel se rechazaba como «archivo binario».
    - UTF-16 si empieza por su BOM; si no, UTF-8 y, si no es válido, Windows-1252. El
      mismo criterio que el visor (ADR 0027 §156). Se devuelve siempre en UTF-8.
    - Cualquier byte vale como Windows-1252, así que se sigue rechazando lo que lleva NUL,
      caracteres de control o bytes que esa codificación no define, y lo que es sobre todo
      UTF-8 con algún byte dañado.
    - En UTF-8 ocupa más que el archivo: si pasa de 1 MB, se corta y se avisa, como un PDF.
    - `write_file` no cambia: escribe en UTF-8.

## Fuera de alcance
Herramientas de administración, purga o gestión de tokens; prompts, recursos y
notificaciones MCP; OAuth.

## Consecuencias
- `pdf-extract` y `lopdf` aumentan el binario; se mide frente al objetivo < 30 MB.
- `SERVER_BUSY` (503) se añade a los códigos comunes (`docs/api/openapi.yaml`); solo
  lo produce `/mcp`.
- Sin sesiones, el servidor no guarda estado MCP en memoria entre peticiones.
