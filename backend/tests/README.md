# Pruebas de integración del backend

Cada archivo se crea en la fase que implementa su dominio (docs/ROADMAP.md).
Los auxiliares compartidos (servidor de prueba, shares temporales, usuarios) van en
`common/mod.rs`.

| Archivo | Fase | Cubre |
|---|---|---|
| `auth.rs` | 1 | RF-1 setup concurrente, RF-2 login, bloqueo, sesiones, CSRF, cambio y restablecimiento de contraseña |
| `permissions.rs` | 1 | RF-3 administración de usuarios, último admin, matriz de permisos, shares ausentes y visibles |
| `tokens.rs` | 1 | RF-11 tokens MCP en «Mi cuenta»: alta, listado sin secreto, revocación, `last_used_at` |
| `web.rs` | 1 | SPA embebida, redirección a la bienvenida, rutas reservadas `/api` y `/mcp` |
| `browse.rs` | 2 | RF-4/RF-10 listado paginado, info, búsqueda; matriz de permisos de lectura; traversal, ocultos, `\`, symlinks (Linux) |
| `downloads.rs` | 2 | RF-6 descarga con `Range`/`If-Range`, ZIP en dos pasos (un uso, sesión, caducidad, revocación), symlinks (Linux) |
| `manage.rs` | 3 | RF-7 crear carpeta, renombrar, mover (resultado por elemento), borrado definitivo admin; matriz de permisos de gestión y papelera; montaje `ro` |
| `trash.rs` | 3 | RF-8 papelera, restauración con conflicto y padres ausentes/ocupados, purga a 30 días, purga y vaciado admin; fallos inyectados y conciliación al arrancar de la papelera |
| `recovery.rs` | 4 | Fallos inyectados entre SQLite y disco de las subidas, reconciliación al arrancar |
| `tus.rs` | 4 | Protocolo tus 1.0, offsets, reintentos, conflictos, limpieza 24 h |
| `mcp.rs` | 6 | RF-11 herramientas, tokens, límites y paridad con REST |

Las pruebas que requieren Linux (`openat2`, PUID/PGID, montajes ro reales) se marcan
con `#[cfg(target_os = "linux")]` y se ejecutan en CI.
