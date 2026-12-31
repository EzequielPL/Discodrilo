# Pruebas de integración del backend

Cada archivo se crea en la fase que implementa su dominio (docs/ROADMAP.md).
Los auxiliares compartidos (servidor de prueba, shares temporales, usuarios) van en
`common/mod.rs`.

| Archivo | Fase | Cubre |
|---|---|---|
| `auth.rs` | 1 | RF-1 setup concurrente, RF-2 login, bloqueo (también con varias líneas `X-Forwarded-For`), sesiones (también que una lectura no espera a quien escribe, ADR 0023 §12), CSRF, cambio y restablecimiento de contraseña |
| `permissions.rs` | 1 | RF-3 administración de usuarios, último admin, matriz de permisos, shares ausentes y visibles |
| `tokens.rs` | 1 | RF-11 tokens MCP en «Mi cuenta»: alta, listado sin secreto, revocación, `last_used_at` |
| `web.rs` | 1 | SPA embebida, rutas `/s/…` con punto en el nombre, redirección a la bienvenida, rutas reservadas `/api`, `/mcp` y de descubrimiento OAuth (`/.well-known/*`, `/register`, `/authorize`, `/token`) |
| `browse.rs` | 2 | RF-4/RF-10 listado paginado, info, búsqueda; matriz de permisos de lectura; traversal, ocultos, `\`, symlinks (Linux) |
| `downloads.rs` | 2 | RF-6 descarga con `Range`/`If-Range`, ZIP en dos pasos (un uso, sesión, caducidad, revocación), symlinks (Linux) |
| `manage.rs` | 3 | RF-7 crear carpeta, renombrar, mover (resultado por elemento), borrado definitivo admin; matriz de permisos de gestión y papelera; montaje `ro` |
| `trash.rs` | 3 | RF-8 papelera, restauración con conflicto y padres ausentes/ocupados, purga a 30 días, purga y vaciado admin; fallos inyectados y conciliación al arrancar de la papelera |
| `uploads.rs` | 4 | RF-5 protocolo tus 1.0, offsets, cortes y reanudación con SHA-256, publicación atómica con conflictos y `finish`, excluidos y traversal, permisos revocados (también mientras llega el último trozo), `Upload-Metadata` en `HEAD`, `X-HTTP-Method-Override`, `ro`, plan de subida, lista de las propias sin completar (`GET /me/uploads`), candado 423, cupo por usuario, publicación aunque el cliente se vaya tras el último byte, `finish` de una publicación cortada, limpieza 24 h (también de shares ausentes), conciliación al arrancar en cada estado, symlinks (Linux) |
| `mcp.rs` | 6 | RF-11 con el cliente `rmcp` real: diez herramientas, tokens (ausente, inválido, revocado, cookie), Origin, `SETUP_REQUIRED`, 405 sin sesiones, 16 MiB, `no-store` en todos los rechazos, límite de 8 peticiones (`SERVER_BUSY`); `ver`, sin acceso y `ro`; permiso y token revocados entre llamadas, `last_used_at`; carpeta quitada en `NOT_FOUND`; paridad con REST; `read_file` (texto, BOM, UTF-16 y Windows-1252, 1 MB, binarios; PDF en subproceso con el binario real: acentos, cifrado, sin texto, dañado/mutado, XObject cíclico que desborda la pila, abanico de XObject cortado por tiempo de uno en uno, bombas de descompresión —solo Linux—, truncado); `write_file` (conflicto, overwrite, carpeta, padre, excluidos, traversal, base64 y base64 MIME, 10 MB); `delete` a la papelera |
| `shares_admin.rs` | 1.2.0 | RF-13 carpetas y discos: migración desde la 1.1.2, instalación nueva vacía, montaje nuevo sin añadir; añadir, quitar y recuperar (permisos, papelera con 7 días de margen, subida a medias); raíz propia por carpeta; un disco y carpetas suyas a la vez, con sus permisos y papeleras, y el 409 al renombrar, mover o borrar desde fuera lo que se comparte aparte (también por MCP); la misma carpeta por dos montajes; disco o carpeta y quién ve el espacio (1.2.1); nombres repetidos; rutas no válidas, ocultas y del sistema; solo admin con CSRF; selector y su límite; espacio de los discos; quitada en cualquier ruta y durante el último trozo; carpeta ausente que vuelve; symlinks y carpetas ilegibles (Unix) |
| `shutdown.rs` | 7 | Parada ordenada del binario real (ADR 0030 §3, solo Unix): `SIGTERM` y `SIGINT` con una conexión ociosa salen con 0 en < 3 s; una petición en curso se corta al vencer el plazo (7 s), antes de los 10 s de `docker stop`; SQLite cerrado sin WAL pendiente |

Las pruebas que requieren Linux (`openat2`, PUID/PGID, montajes ro reales) se marcan
con `#[cfg(target_os = "linux")]` y se ejecutan en CI.
