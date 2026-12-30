# Arquitectura

Un binario Rust estático (musl) sirve, en el mismo puerto, la SPA React embebida, la
API REST (`/api/v1`) y el servidor MCP (`/mcp`). SQLite persistente en `/data`;
archivos reales en `/shares/<montaje>`. Los archivos no se indexan en SQLite: se lee
el filesystem directamente para convivir con Plex/Jellyfin, que usan las mismas
carpetas.

```mermaid
flowchart TD
 Web[React SPA] --> API[Axum REST /api/v1]
 AI[Cliente MCP] --> MCP[rmcp Streamable HTTP /mcp]
 API --> Auth[auth: sesión + CSRF]
 MCP --> Tok[auth: token Bearer]
 Auth --> Dom[Servicios de dominio]
 Tok --> Dom
 Dom --> Perm[permissions]
 Dom --> FS[filesystem]
 Dom --> DB[(db: SQLite /data)]
 Dom --> PDF[text: hijo de extracción PDF]
 FS --> Shares[/shares/]
```

## Proceso

- **Un contenedor, un proceso** (ADR 0002). El binario es el `ENTRYPOINT`; no hay
  shell, supervisor ni servicios auxiliares.
- **Arranque** (`main.rs`): lee la configuración del entorno (`config`), aplica
  `UMASK`, crea `/data` y, si arranca como root, le da `PUID:PGID` y abandona los
  privilegios (`privileges`), todo antes de crear el runtime Tokio. Después abre
  SQLite y aplica migraciones, detecta los montajes y abre los shares, concilia la
  papelera y las subidas interrumpidas (`AppState::initialize`) y escucha en `PORT`.
- **Parada ordenada** (ADR 0030 §3): con `SIGTERM`/`SIGINT` deja de aceptar
  conexiones, espera como mucho 7 s a las peticiones en curso y cierra SQLite.
- **Extracción de texto PDF** (ADR 0022 y 0029): `read_file` de MCP convierte PDF a
  texto en un **hijo efímero del mismo binario** (`discodrilo __extract-pdf`), uno
  cada vez, con el entorno vacío, el PDF por stdin y el texto por stdout. El hijo se
  limita a sí mismo (memoria, CPU, sin archivos nuevos), se mata a los 10 s y muere
  con el padre. Existe porque `pdf-extract` puede desbordar la pila, no terminar o
  agotar la memoria con PDF hostiles, y eso no se puede contener dentro del proceso
  del servidor. Es la única excepción a «un proceso» y no es un servicio: no
  escucha, no persiste y no ve `/data` ni `/shares`.

## Módulos del backend (`backend/src`)

Capas (`lib.rs`): `api` y `mcp` son adaptadores sin lógica propia; los módulos de
dominio contienen la lógica y piden autorización a `permissions`; solo `filesystem`
toca `/shares` y solo `db` ejecuta SQL.

| Capa | Módulo | Responsabilidad |
|---|---|---|
| Adaptadores | `api` | REST `/api/v1`: traduce HTTP ↔ servicios de dominio. Contrato: `docs/api/openapi.yaml` (ADR 0011). |
| | `mcp` | `/mcp` con `rmcp`, sin estado y con las diez herramientas de RF-11; sin herramientas de administración (ADR 0028, `docs/api/mcp.md`). |
| | `web` | SPA embebida con `rust-embed` y fallback a `index.html`; redirige a la bienvenida mientras no hay admin. |
| Núcleo | `auth` | Primer arranque, login con bloqueo, sesiones, CSRF, contraseñas argon2id y tokens MCP; resuelve el `Principal`. |
| | `permissions` | Autorización pura, sin E/S: rol + nivel del share (ninguno/ver/editar) + `ro` → permitido o denegado. Reutilizable por futuros accesos (SMB/WebDAV). |
| | `filesystem` | Único acceso a `/shares`: rutas confinadas con `cap-std`, symlinks, ocultos, `.discodrilo`, `ro`, rename atómico y staging (ADR 0020). |
| | `db` | Pool `sqlx`, WAL, claves foráneas, migraciones (`backend/migrations`) y repositorios (ADR 0001). |
| Dominios | `shares` | Montajes de `/shares/*`, detectados al arrancar, y carpetas que el admin comparte de ellos, sin reiniciar, también superpuestas (ADR 0034 §12); disco en el que está cada una, espacio y solo lectura. Conserva los permisos de shares ausentes o quitados. Listado y gestión (crear, renombrar, mover). |
| | `uploads` | tus 1.0 (núcleo + `creation` + `termination`), plan de conflictos, publicación atómica e historial por usuario (ADR 0005, 0026). |
| | `downloads` | Streaming con `Range` y ZIP sin compresión al vuelo con ZIP64 (ADR 0019, 0021). |
| | `trash` | Papelera, restauración y purga; cada operación se anota antes de tocar el disco y se concilia al arrancar (ADR 0008, 0025). |
| | `preview` | PDF, texto ≤ 1 MiB e imágenes; tipo por extensión, SVG sin scripts (ADR 0027). |
| | `text` | Lectura como texto para MCP, incluida la extracción PDF en el hijo. |
| | `search` | Búsqueda recursiva por nombre sin índice, por niveles desde la carpeta abierta, ≤ 200 resultados y 10 s (ADR 0024). |
| | `users` | Gestión de usuarios y matriz de permisos; protege al último admin en transacción. |
| | `updates` | Versión instalada y consulta de la última a GitHub (ADR 0031, 0032). |
| Mantenimiento | `maintenance` | Tarea Tokio horaria: sesiones caducadas, contadores de bloqueo, purga de papelera a 30 días (no en los shares quitados), subidas abandonadas 24 h y, una vez al día, la versión nueva. |

REST y MCP llaman a los mismos servicios de dominio con el mismo `Principal`, así
que un usuario tiene exactamente los mismos permisos por las dos vías. Los permisos
se consultan en cada operación, nunca se guardan en la sesión ni en el token.

## Datos

- **`/data/discodrilo.db`** (SQLite): usuarios, permisos por share, sesiones, tokens
  MCP (solo hash), shares conocidos (añadidos o quitados), entradas de papelera, subidas
  en curso e historial de subidas de cada usuario, y la última versión consultada.
- **`<share>/.discodrilo/`**: `uploads/` (staging de subidas) y `trash/` (papelera).
  Está oculto en el listado, la búsqueda, el ZIP y el MCP, y no se puede direccionar.
- Los archivos subidos o creados heredan `PUID:PGID` y `UMASK` del proceso.

## Seguridad

- **Rutas** (ADR 0007, 0020): toda ruta de cliente es relativa al share, se valida
  (`..`, absolutas, `.discodrilo`; `\` solo se rechaza en nombres nuevos, ADR
  0016) y se resuelve con `cap-std` dentro del share. Una carpeta de un montaje es su
  propia raíz: desde ella no se llega al resto del disco (ADR 0034).
  Los symlinks que salen del share se listan deshabilitados y no se pueden abrir.
  En la raíz del share, los elementos del sistema de Windows se tratan como los
  ocultos (ADR 0033).
  Los montajes `ro` son de solo lectura para todos, incluido el admin.
- **Sesiones** (ADR 0010, 0023): cookie `HttpOnly`, `SameSite=Lax` y `Secure` solo
  bajo HTTPS, 30 días desde el último uso; cambiar la contraseña cierra las demás.
- **CSRF** (ADR 0018): token por sesión enviado en una cabecera en cada petición que
  modifica.
- **Login** (ADR 0013): 5 fallos por usuario/IP bloquean 1 minuto; la IP solo se
  toma de `X-Forwarded-For` si la conexión viene de `TRUSTED_PROXIES`.
- **MCP**: solo `Authorization: Bearer` con un token activo (la cookie nunca vale),
  comprobación de `Origin`, límite de cuerpo y de peticiones simultáneas.
- **Versiones nuevas** (ADR 0031, 0032): Discodrilo avisa, pero no se actualiza ni tiene
  acceso a Docker. La única petición saliente es la consulta diaria a `api.github.com`,
  sin credenciales.

## Frontend (`frontend/src`)

React 19 + Vite + TypeScript + Tailwind v4 (ADR 0004). `app` (arranque, rutas y
marco), `features/<dominio>` (pantallas: auth, shares, explorer, transfers, viewer,
trash, users, updates, account, errors), `components/ui` (primitivas), `lib` (cliente de la
API) y `styles` (tokens). Datos con TanStack Query, listados virtualizados con
TanStack Virtual, subidas con `tus-js-client` y PDF con `pdf.js`. Diseño:
`DESIGN_SYSTEM.md`; pantallas: `UI_SPECIFICATION.md`.

## Empaquetado

`Dockerfile` multi-stage (ADR 0002, 0030): compila el frontend, lo embebe en el
binario y compila en cruzado a musl con `cargo-zigbuild` para `amd64` y `arm64`; la
imagen final es `alpine` con el binario y los datos de zona horaria. CI en cada
push/PR (`.github/workflows/ci.yml`) y publicación en GHCR con cada tag `v*`
(`release.yml`). Versiones publicadas: `ROADMAP.md`.
