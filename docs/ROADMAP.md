# Roadmap

Fases del plan aprobado (2026-12-05). Cada fase termina con sus pruebas pasando y con
la skill `discodrilo-verificar`. Ninguna fase se da por completada sin cumplir su
criterio de salida.

| Fase | Trabajo | Criterio de salida |
|---|---|---|
| **0. Contratos y riesgos** ✅ | Decisiones (`docs/decisions/`), OpenAPI, contrato MCP, pruebas técnicas de musl, biblioteca PDF, confinamiento de rutas y ZIP64. Generar `Cargo.lock`. | Viabilidad comprobada en `amd64` y `arm64`; riesgos abiertos identificados. Completada el 2026-12-06: `docs/spikes/fase0.md`, ADR 0020–0022. |
| **1. Base, identidad y autorización** ✅ | SQLite y migraciones, setup, login, sesiones, CSRF, usuarios, permisos, tokens MCP, SPA embebida. | Setup concurrente seguro, último admin protegido, CSRF y bloqueo de login probados, matriz de permisos completa. Completada el 2026-12-06: ADR 0023, `backend/tests/`. |
| **2. Filesystem y lectura** ✅ | Descubrimiento de shares, rutas seguras, listado, info, búsqueda, descarga con `Range` y ZIP. Explorador básico. | Sin acceso no se obtiene nada por ninguna ruta; traversal, symlinks, ocultos, `Range`, ZIP64 y miles de entradas probados. Completada el 2026-12-07: ADR 0024, `backend/tests/browse.rs` y `downloads.rs`. |
| **3. Gestión y papelera** ✅ | Crear, renombrar, mover, borrar, restaurar, purga y reconciliación. | Restauración con conflictos, 30 días, purga solo admin, fallos inyectados sin pérdida silenciosa. Completada el 2026-12-07: ADR 0025, `backend/tests/manage.rs` y `trash.rs`. |
| **4. Subida reanudable** ✅ | tus, plan de conflictos, carpetas, staging, progreso y limpieza de 24 h. | Protocolo, offsets, `ro`, permisos revocados y disco lleno probados; 20 GB interrumpida y reanudada con hash correcto. Completada el 2026-12-07: ADR 0026, `backend/tests/uploads.rs`; 20 GiB reanudada con SHA-256 correcto en la aceptación del 2026-12-09 (`tests/acceptance`, fila 4); disco lleno a mitad de subida probado el 2026-12-17 (`tests/acceptance`, fila 11): la web mostraba «Sin conexión» en lugar de «Disco lleno»; arreglado (ADR 0026 §22). |
| **5. UI y visores** ✅ | Todas las pantallas de §7, Forest y claro, móvil, accesibilidad y visor PDF/texto/imagen. | E2E de admin, `editar` y `ver`; SVG sin scripts; teclado y foco; las subidas siguen al navegar. Completada el 2026-12-08: ADR 0027, `backend/tests/preview.rs`, `tests/e2e`. |
| **6. MCP** ✅ | `rmcp`, las diez herramientas, errores y guía del cliente. | Cliente MCP real, paridad con REST, revocación efectiva, límites, sin herramientas de administración. Completada el 2026-12-09: ADR 0028 y 0029, `backend/tests/mcp.rs`; probado con MCP Inspector y Claude Code. |
| **7. Distribución y entrega** ✅ | Docker definitivo, CI y release, README completo, copia de seguridad. | Un proceso, ambas arquitecturas, PUID/PGID/UMASK correctos, imagen < 30 MB medida, tag `v*` publica versión y `latest`. Completada el 2026-12-09: ADR 0030, aceptación en `tests/acceptance` (filas 1–5, 7, 9 y 10); CI en GitHub en verde y fila 8 cumplida el 2026-12-17 con el tag `v0.1.0` (amd64 y arm64 en GHCR). |

Bibliotecas del frontend: ADR 0004. Procedimientos de aceptación: `tests/acceptance/`.

## Versiones

Cada tag `v*` publica `ghcr.io/ezequielpl/discodrilo:<versión>` y `latest` para
`amd64` y `arm64` (README «Publicación de versiones»).

| Versión | Commit | Contenido |
|---|---|---|
| `v0.1.0` | `91ca107` (2026-12-15) | Fases 0–7 completas. Primera publicación en GHCR, el 2026-12-17 (aceptación, fila 8). |
| `v0.1.1` | `dab013b` (2026-12-17) | Disco lleno a mitad de subida: la web muestra «Disco lleno» en lugar de «Sin conexión» (ADR 0026 §22). Aceptación completa el 2026-12-18. |
| `v1.0.0` | `9b44b76` (2026-12-21) | Versión de entrega: pulido visual y menú contextual del explorador en escritorio (ADR 0027 §80). Aceptación repetida sobre la imagen publicada el 2026-12-21 (`tests/acceptance`). |
| `1.1.0` | `bf5a4e1` (2026-12-24) | Buscar en todas las carpetas a la vez, papelera de todas las carpetas, historial de subidas y renovación de la interfaz. **Sin imagen**: el tag se creó sin la `v` y no lanzó la publicación; sus cambios salen en la `v1.1.1`. |
| `v1.1.1` | `397c3a0` (2026-12-24) | Aviso de versiones nuevas y actualización desde la web (RF-12, ADR 0031) y borrado seguro de un enlace que cambia durante la operación (ADR 0024). Imagen publicada comprobada el 2026-12-24 (aceptación, fila 8). |
| `v1.1.2` | `89b4729` (2026-12-25) | Solo el aviso de versiones nuevas: se retira la actualización desde la web y «Cómo actualizar» explica los pasos, con la copia de `/data` primero (ADR 0032). Logotipo nuevo (ADR 0027 §97) y elementos del sistema de Windows ocultos al compartir un disco entero (ADR 0033). Imagen publicada comprobada el 2026-12-25 (aceptación, fila 8). |
| `v1.2.0` | `0a60ce4` (2026-12-25) | Carpetas y discos: el admin elige en Ajustes qué se comparte de lo montado, sin reiniciar, y ve el espacio de cada disco (RF-13, ADR 0034). La base de datos migra: copiar `/data` antes de actualizar. |
| `v1.2.1` | `1144652` (2026-12-26) | Discos separados de las carpetas en Inicio y en el menú; un disco y carpetas suyas se comparten a la vez, cada uno con sus permisos (ADR 0034 §11–13); carpetas en cuadrícula o en lista y selección sin casillas (ADR 0027 §100–103); guía para añadir un disco. Sin migración. |
| `v1.2.2` | sin publicar | Pulido visual y de uso (ADR 0027 §104–160): barra de secciones al pie en móvil; eliminar y mover se pueden deshacer; las subidas a medias se ven en «Transferencias» y se pueden continuar o descartar (ADR 0026 §30); conflictos con los dos archivos a la vista; avisos antes de perder cambios sin guardar; botón para ver la contraseña. La búsqueda empieza por la carpeta abierta (ADR 0024 §15); los números se ordenan por su valor (§16); los textos antiguos de Windows se leen, también por MCP (ADR 0028 §18); la selección dice de cuántos es; avisos al fallar una descarga y con fotos dañadas; la web se descarga comprimida. Sin migración. |
