# Decisiones (ADR)

Decisiones aprobadas sobre lo que `REQUIREMENTS.md` deja abierto o ambiguo. Para
añadir una, usa la skill `discodrilo-registrar-decision`.

| ADR | Decisión | Estado |
|---|---|---|
| [0001](0001-sqlx-sqlite.md) | `sqlx` con SQLite, WAL y migraciones | aceptada |
| [0002](0002-imagen-alpine-musl-un-proceso.md) | Alpine + binario musl; un proceso que abandona privilegios | aceptada; precisada por 0029 y 0030 |
| [0003](0003-mcp-rmcp.md) | MCP con `rmcp` y Streamable HTTP en `/mcp` | aceptada |
| [0004](0004-bibliotecas-frontend.md) | Bibliotecas del frontend | aceptada |
| [0005](0005-subidas-tus.md) | Subidas tus: trozos de 8 MiB, preflight y revalidación | aceptada |
| [0006](0006-tema-visual.md) | Forest oscuro y adaptación clara automática | aceptada |
| [0007](0007-rutas-y-shares.md) | Shares por nombre, ocultos bloqueados, sin operaciones entre dispositivos | aceptada; modificada en parte por 0034 |
| [0008](0008-reemplazo-y-restauracion.md) | Reemplazo atómico sin versionado; restauración recrea padres | aceptada |
| [0009](0009-limites-mcp.md) | Límites de `read_file` y `write_file` | aceptada |
| [0010](0010-identidad-y-sesiones.md) | Primer arranque, nombres de usuario y tokens al cambiar contraseña | aceptada |
| [0011](0011-api-rest-versionada.md) | API REST versionada en `/api/v1` con errores comunes | aceptada |
| [0012](0012-licencia-mit.md) | Licencia MIT | aceptada |
| [0013](0013-bloqueo-de-login.md) | Bloqueo de login por usuario + IP, en memoria | aceptada |
| [0014](0014-share-sin-acceso-403.md) | Share sin acceso responde 403 | aceptada |
| [0015](0015-reset-de-contrasena-por-admin.md) | El reset del admin cierra sesiones y conserva tokens | aceptada |
| [0016](0016-barra-invertida-en-nombres.md) | `\` válida en nombres existentes, prohibida en nuevos | aceptada |
| [0017](0017-variables-de-desarrollo.md) | `DISCODRILO_SHARES_DIR` y `DISCODRILO_DATA_DIR` para desarrollo | aceptada |
| [0018](0018-token-csrf.md) | Token CSRF por sesión en cabecera `X-CSRF-Token` | aceptada |
| [0019](0019-descarga-zip-en-dos-pasos.md) | Descarga ZIP en dos pasos (`POST` + `GET`) | aceptada |
| [0020](0020-confinamiento-con-cap-std.md) | Confinamiento de rutas con `cap-std` | aceptada |
| [0021](0021-zip-en-streaming.md) | ZIP sin compresión en streaming con `zip` | aceptada |
| [0022](0022-extraccion-de-texto-pdf.md) | Extracción de texto PDF con cuatro defensas | sustituida en parte por 0029 |
| [0023](0023-parametros-de-identidad.md) | Parámetros de identidad y alcance de la fase 1 | aceptada |
| [0024](0024-lectura-listado-busqueda-zip.md) | Listado paginado, symlinks, búsqueda, `Range` y ZIP | aceptada |
| [0025](0025-gestion-y-papelera.md) | Gestión de archivos y papelera | aceptada |
| [0026](0026-subida-reanudable.md) | Subida reanudable tus: offset, publicación, conflictos y limpieza | aceptada |
| [0027](0027-visor-e-interfaz.md) | Visor (tipos, cabeceras, pdf.js), menú, tipografía, accesibilidad y E2E | aceptada |
| [0028](0028-servidor-mcp.md) | Servidor MCP sin estado: Origin, read_file, write_file, resultados y guía | aceptada |
| [0029](0029-extraccion-pdf-en-subproceso.md) | Extracción de texto PDF en un subproceso del mismo binario, con límites | aceptada |
| [0030](0030-distribucion-y-entrega.md) | Distribución: Alpine, parada ordenada, CI con humo y 30 MB, release, README y aceptación | aceptada; precisada por 0031 |
| [0031](0031-aviso-y-actualizacion.md) | Aviso de versiones nuevas (GitHub) y actualización con un script del host | aceptada; actualización retirada por 0032 |
| [0032](0032-sin-actualizacion-desde-la-web.md) | Se retira la actualización desde la web: aviso y guía | aceptada |
| [0033](0033-elementos-del-sistema-de-windows.md) | Elementos del sistema de Windows ocultos en la raíz de un share | aceptada |
| [0034](0034-carpetas-y-discos.md) | Carpetas y discos: el admin elige qué se comparte de lo montado | aceptada |

Repositorio: `EzequielPL/Discodrilo`; imagen: `ghcr.io/ezequielpl/discodrilo`.
Resultados de la fase 0: [docs/spikes/fase0.md](../spikes/fase0.md).
