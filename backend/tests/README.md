# Pruebas de integración del backend

Cada archivo se crea en la fase que implementa su dominio (docs/ROADMAP.md).
Los auxiliares compartidos (servidor de prueba, shares temporales, usuarios) van en
`common/mod.rs`.

| Archivo | Fase | Cubre |
|---|---|---|
| `auth.rs` | 1 | RF-1 setup concurrente, RF-2 login, bloqueo, sesiones, CSRF, cambio de contraseña |
| `permissions.rs` | 1 | RF-3 matriz rol × nivel × ro vía API, último admin |
| `filesystem.rs` | 2 | Traversal, symlinks, ocultos, `.discodrilo`, ro, listados grandes, `Range`, ZIP64 |
| `trash.rs` | 3 | RF-7/RF-8 gestión, papelera, restauración con conflicto, purga |
| `recovery.rs` | 3–4 | Fallos inyectados entre SQLite y disco, reconciliación al arrancar |
| `tus.rs` | 4 | Protocolo tus 1.0, offsets, reintentos, conflictos, limpieza 24 h |
| `mcp.rs` | 6 | RF-11 herramientas, tokens, límites y paridad con REST |

Las pruebas que requieren Linux (`openat2`, PUID/PGID, montajes ro reales) se marcan
con `#[cfg(target_os = "linux")]` y se ejecutan en CI.
