# Discodrilo — Solicitud técnica

**Versión:** 1.0 · **Fecha:** 2026-12-05

## 1. Resumen

Aplicación web autoalojada, distribuida como **una única imagen Docker**, que
expone una o varias carpetas del host para navegarlas, subir, descargar y
organizar archivos desde el navegador. Multiusuario con permisos por carpeta.
Incluye un servidor **MCP** para acceso desde asistentes de IA.

Se despliega en un servidor doméstico que también sirve contenido multimedia
(Plex/Jellyfin). Uso en red local o por VPN (Tailscale).

## 2. Alcance

### Incluido

- Navegación, subida, descarga, creación de carpetas, renombrado, movimiento y
  borrado (con papelera).
- Previsualización de PDF, texto e imágenes.
- Búsqueda por nombre.
- Gestión de usuarios y permisos desde la web.
- Servidor MCP.
- README, repositorio en GitHub, CI y publicación de la imagen.

### Excluido (v1)

- SMB/Samba, WebDAV o cualquier montaje como unidad de red.
- Exposición a internet: HTTPS, enlaces públicos, registro abierto.
- Reproducción de vídeo/audio, miniaturas, transcodificación.
- Cuotas por usuario, sincronización de escritorio.

## 3. Stack obligatorio

| Capa | Tecnología |
|---|---|
| Backend | **Rust** — `axum`, `tokio`, SQLite (`sqlx` o `rusqlite`), `argon2`, `tower-http` |
| Frontend | **React + Vite** + TypeScript + Tailwind |
| MCP | SDK oficial de Rust (`rmcp`) o equivalente, transporte Streamable HTTP |
| Empaquetado | Frontend embebido en el binario (`rust-embed`); binario estático (musl) |
| Imagen | Docker multi-stage, base `alpine` o `distroless` |

Restricción: **un solo contenedor y un solo proceso**. Sin `docker compose`
obligatorio ni servicios auxiliares.

## 4. Despliegue y configuración

```bash
docker run -d --name discodrilo \
  -p 8080:8080 \
  -e PUID=1000 -e PGID=1000 \
  -v /media/peliculas:/shares/peliculas \
  -v /data/archivos:/shares/archivos:ro \
  -v discodrilo-data:/data \
  ghcr.io/<usuario>/discodrilo:latest
```

- Cada subcarpeta de `/shares` es un **montaje** («disco»), detectado al
  arrancar; su nombre es el del directorio. El admin elige qué **carpetas
  compartidas** salen de ellos (RF-13).
- Montajes `:ro` se tratan como solo lectura para todos.
- `/data` contiene la base de datos SQLite (usuarios, permisos, sesiones,
  tokens).

| Variable | Defecto | Descripción |
|---|---|---|
| `PUID` / `PGID` | `1000` | Dueño de los archivos creados |
| `UMASK` | `002` | Máscara de permisos de archivos creados |
| `PORT` | `8080` | Puerto HTTP |
| `TZ` | `UTC` | Zona horaria |
| `TRUSTED_PROXIES` | vacío | Proxies cuyo `X-Forwarded-For` se acepta |

## 5. Requisitos funcionales

### RF-1 Primer arranque
Si no existen usuarios, toda ruta redirige a una pantalla de bienvenida donde
se crea el primer usuario, con rol admin. Tras ello la pantalla deja de estar
disponible, y un paso que se puede saltar permite elegir las carpetas (RF-13).

### RF-2 Autenticación
Login con usuario y contraseña. Sesión por cookie de 30 días. Si la sesión
caduca, se redirige al login y luego a la ruta original. Cada usuario puede
cambiar su contraseña (cierra sus otras sesiones).

### RF-3 Usuarios y permisos
- Roles: **admin** (acceso total y gestión) y **usuario**.
- Permiso por usuario y carpeta compartida: `ninguno`, `ver` (navegar,
  descargar, previsualizar, buscar) o `editar` (además subir, crear,
  renombrar, mover, borrar).
- El admin crea, edita y borra usuarios, restablece contraseñas y asigna
  permisos. No se puede eliminar ni degradar al último admin.
- Carpetas nuevas: `ninguno` para no-admins. Los permisos de una carpeta que
  desaparece o se quita se conservan por si vuelve.
- Un usuario solo ve las carpetas a las que tiene acceso.

### RF-4 Navegación
Listado con nombre, tipo, tamaño y fecha; ordenación; selección múltiple;
migas de pan. Las carpetas se ven en cuadrícula o en lista, a elegir (a petición el
2026-12-26, ADR 0027 §103). Los archivos ocultos (`.*`) no se muestran, ni los elementos del
sistema de Windows en la raíz de una carpeta compartida (a petición el 2026-12-25,
ADR 0033). Debe funcionar con carpetas de miles de elementos.

### RF-5 Subida
- Archivos y carpetas completas, por botón o arrastrar y soltar.
- **Reanudable** mediante protocolo **tus 1.0** (núcleo + `creation` +
  `termination`), implementado en el backend.
- Escritura en `<share>/.discodrilo/uploads` y `rename` atómico al destino al
  completar. Subidas abandonadas se eliminan a las 24 h.
- Conflictos de nombre detectados antes de transferir: reemplazar, renombrar
  (`archivo (1).ext`) u omitir, con "aplicar a todos", comparando tamaño y fecha de los
  dos archivos (a petición el 2026-12-28). Carpetas existentes se fusionan.
- Se excluyen `.DS_Store`, `Thumbs.db`, `desktop.ini` y `._*`.
- Panel de progreso con velocidad, tiempo restante, pausa, reintento y motivo
  de error (disco lleno, sin permiso, solo lectura).

### RF-6 Descarga
Archivos en streaming con soporte `Range`. Carpetas o selección múltiple como
`.zip` generado al vuelo, sin compresión, excluyendo ocultos.

### RF-7 Gestión
Crear carpeta, renombrar y mover (dentro de la misma carpeta compartida).
Nombres que empiecen por `.` no permitidos.

### RF-8 Papelera
- Borrar mueve a `<share>/.discodrilo/trash` sin preguntar, y el aviso permite deshacerlo
  (a petición el 2026-12-28, ADR 0027 §113). Purga automática a los 30 días,
  salvo en las carpetas quitadas (RF-13).
- Usuarios con `editar` ven la papelera y restauran (a la ruta original; si
  existe, como `nombre (restaurado)`).
- Solo un admin puede borrar definitivamente o vaciar, siempre con confirmación.

### RF-9 Previsualización
PDF, texto (hasta 1 MB) e imágenes soportadas por el navegador (SVG sin
ejecución de scripts), con navegación anterior/siguiente. Otros tipos: opción
de descarga.

### RF-10 Búsqueda
Por nombre, sin distinguir mayúsculas ni acentos, recursiva en la carpeta
compartida actual. Sin índice. Máximo 200 resultados y 10 s; se avisa si hay
más. Fuera de una carpeta compartida se puede buscar en todas las accesibles;
los límites se aplican a cada una, y lo que está en dos a la vez sale una sola vez.

### RF-11 MCP
- Endpoint `/mcp` en el mismo binario y puerto.
- Autenticación con **tokens personales** (`Authorization: Bearer`), creados
  y revocados por cada usuario en "Mi cuenta", mostrados una sola vez,
  guardados con hash, con fecha de último uso.
- Cada llamada se ejecuta con los permisos del usuario dueño del token.
- Herramientas: `list_shares`, `list_dir`, `search`, `get_info`, `read_file`
  (texto y PDF como texto, hasta 1 MB), `create_folder`, `rename`, `move`,
  `delete` (siempre a la papelera), `write_file` (hasta 10 MB; error si existe
  salvo `overwrite: true`).
- Sin herramientas de administración.

### RF-12 Aviso de versiones nuevas
Añadido a petición el 2026-12-24 (ADR 0031) y reducido al aviso el 2026-12-25 (ADR
0032). Solo para el admin.
- Consulta a GitHub una vez al día, y a petición, la última versión publicada. Se
  puede desactivar. No envía datos de archivos ni de usuarios.
- Si hay una versión nueva, un aviso emergente una vez y una notificación que permanece.
- «Cómo actualizar» muestra las órdenes, que empiezan por guardar una copia de `/data`.
  Discodrilo no se actualiza a sí mismo y el contenedor nunca tiene acceso a Docker.

### RF-13 Carpetas y discos
Añadido a petición el 2026-12-25 (ADR 0034). Solo para el admin; nada nuevo en el MCP.
- Añade y quita carpetas compartidas desde la web, sin reiniciar: un disco entero,
  carpetas suyas o ambas cosas a la vez, cada una con sus permisos y su papelera (a
  petición el 2026-12-26). El permiso sobre un disco incluye todo lo que hay en él; el
  de una carpeta, solo ella.
- Una carpeta compartida no se renombra, mueve ni borra desde el disco que la contiene:
  antes hay que quitarla.
- Discos y carpetas se distinguen en la interfaz. De una carpeta se dice en qué disco
  está; el tamaño y el espacio libre de un disco los ve quien tiene permiso sobre él.
- Una carpeta montada después no se añade sola: se avisa al admin.
- Quitar una carpeta solo la oculta, para todos. Se conservan sus archivos, permisos y
  papelera, que no se purga mientras está quitada; al volver a añadirla se recupera todo
  y quedan al menos 7 días para restaurar.
- Las carpetas con el mismo nombre se distinguen solas: «Fotos (Disco E)» y, si aún
  coinciden, un número.
- Una instalación nueva no comparte nada hasta que el admin elige. Al actualizar desde una
  versión anterior, lo que ya se compartía sigue igual.
- «Discos» muestra el espacio usado y libre de cada disco montado, y una guía para montar
  otro. Discodrilo no monta discos.

## 6. Requisitos no funcionales

- **Seguridad:** toda ruta se valida contra la carpeta compartida tras resolver
  symlinks; symlinks que apuntan fuera se muestran deshabilitados. Contraseñas
  con argon2id. Cookie `HttpOnly`, `SameSite=Lax`, `Secure` solo bajo HTTPS.
  Protección CSRF por cabecera. Límite de 5 intentos de login fallidos por
  usuario/IP con bloqueo de 1 minuto.
- **Archivos grandes:** subidas y descargas en streaming, sin cargar en
  memoria; archivos de decenas de GB.
- **Permisos en disco:** archivos creados con `PUID`/`PGID`/`UMASK`.
- **Imagen:** multi-arquitectura (`amd64`, `arm64`), objetivo < 30 MB.
- **UI:** en español, modo claro/oscuro según el sistema, responsive (móvil
  usable). Diseño cuidado y propio; no un panel de administración genérico.
- **Extensibilidad:** la lógica de permisos debe ser un módulo independiente,
  reutilizable por futuros accesos (SMB/WebDAV).

## 7. Pantallas

| Pantalla | Contenido y estados |
|---|---|
| Bienvenida | Crear admin; errores de validación |
| Elige tus carpetas | Segundo paso de la bienvenida, solo admin: disco o carpeta que se comparte; «Ahora no» (añadida a petición el 2026-12-25) |
| Login | Error de credenciales; bloqueo con cuenta atrás; sesión caducada |
| Inicio | Buscador; discos (permiso, uso, espacio libre y total, casi lleno) y carpetas (permiso, solo lectura, disco, espacio libre); vacío sin carpetas asignadas; vacío sin carpetas añadidas (admin); discos y carpetas montadas sin añadir (admin) |
| Navegador | Listado con las carpetas en cuadrícula o en lista, plegadas si son muchas y hay archivos debajo, y los archivos siempre en lista; ordenar, acciones según permiso, menú Subir (archivos/carpeta), aviso de solo lectura, vacío, cargando, error |
| Navegador (móvil) | Barra de secciones al pie (a petición el 2026-12-28), lista compacta, menú por elemento, selección por pulsación larga, botón flotante de subida |
| Overlay de arrastre | Solo con permiso `editar` |
| Panel de subidas | Progreso, pausa, error con motivo, conflicto pendiente, completado, minimizado, oculto; aviso al cerrar la pestaña |
| Transferencias | Subidas en curso; subidas a medias, para seguirlas o cancelarlas (a petición el 2026-12-27); historial de las subidas propias; vacío (añadida a petición el 2026-12-23) |
| Diálogo de conflicto | Tamaño y fecha de los dos archivos; guardar los dos (renombrar) / no subirlo (omitir) / reemplazar, aplicar a todos |
| Nueva carpeta / Renombrar | Validación de nombre |
| Mover a… | Selector de carpeta, crear carpeta, destinos inválidos deshabilitados |
| Borrado | A la papelera sin diálogo, con «Deshacer»; resultado si algo no se pudo eliminar (a petición el 2026-12-28; antes, confirmación con variante definitiva para admin). El borrado definitivo, con confirmación, en Papelera |
| Visor | PDF, texto, imagen; anterior/siguiente; no previsualizable |
| Búsqueda | Buscando, resultados con ruta, sin resultados, límite alcanzado |
| Papelera | Ruta original, autor, días restantes; restaurar; vaciar (admin); vacía |
| Admin › Usuarios | Lista con rol y qué carpetas edita y cuáles solo ve; menú de acciones |
| Admin › Usuario | Datos, rol, matriz de permisos (oculta para admin) con el aviso de lo que incluye un disco, cambios sin guardar y aviso al salir, al cerrar sesión y al pasar a administrador (a petición el 2026-12-28), errores |
| Mi cuenta | Cambio de contraseña; tokens MCP (crear, copiar una vez, revocar) |
| Notificaciones | Panel del admin: versión nueva con «Cómo actualizar»; vacío; avisos desactivados (añadida a petición el 2026-12-24) |
| Ajustes | Admin: carpetas compartidas (añadir, quitar, no disponible), discos con su espacio (a petición el 2026-12-25), versión instalada y última, buscar ahora, avisos (añadida a petición el 2026-12-24) |
| Añadir carpeta | Admin: selector de discos y carpetas; ya añadida, sin permiso de lectura (añadida a petición el 2026-12-25) |
| Cómo conectar otro disco o carpeta | Admin: guía con la ruta y el nombre, y, para copiar, la orden que vuelve a crear el contenedor con lo que ya tiene y lo nuevo, o las líneas de Compose (añadida a petición el 2026-12-26; la orden completa, el 2026-12-29) |
| Cómo actualizar | Pasos con órdenes para copiar: copia de `/data`, Compose y `docker run` (añadida a petición el 2026-12-24) |
| Error | 404; servidor inalcanzable |
| Avisos (toasts) | Éxito, error e información |

Maquetas de referencia: pendientes; se adjuntarán en `docs/mockups/`.

## 8. Entregables

1. Código fuente en un repositorio de **GitHub**.
2. `Dockerfile` multi-stage.
3. **CI (GitHub Actions)** en cada push/PR: `cargo fmt --check`, `clippy`,
   `cargo test`, lint, typecheck y tests del frontend, build de la imagen.
4. **Release** al crear un tag `v*`: imagen multi-arquitectura publicada en
   `ghcr.io` con etiqueta de versión y `latest`.
5. **README completo** en español: descripción y capturas, inicio rápido,
   variables de entorno, montaje de carpetas y convivencia con
   Plex/Jellyfin, usuarios y permisos, papelera, configuración del MCP en
   Claude con lista de herramientas, actualización y copia de seguridad de
   `/data`, acceso remoto por Tailscale, desarrollo local y publicación de
   versiones.
6. Tests: unitarios de permisos y validación de rutas (incluye path traversal
   y symlinks), integración de la API y del protocolo tus.

## 9. Criterios de aceptación

- Con un único `docker run` la aplicación arranca y muestra la bienvenida.
- Un usuario con `ver` no puede modificar nada, ni por web ni por MCP.
- Un usuario sin acceso a una carpeta no puede listarla ni descargar de ella
  por ninguna ruta, incluidas rutas manipuladas y symlinks.
- Una subida de 20 GB interrumpida se reanuda sin volver a empezar y el
  archivo no aparece con su nombre final hasta completarse.
- Los archivos subidos pertenecen a `PUID:PGID` y son legibles por otros
  servicios del host.
- Un archivo borrado puede restaurarse desde la papelera durante 30 días.
- Un cliente MCP con token opera con los permisos de su usuario.
- Un tag `v*` publica la imagen en `ghcr.io` para `amd64` y `arm64`.

## 10. Decisiones abiertas al desarrollador

Estructura interna del código, biblioteca de componentes base, formato de la
API REST, `sqlx` vs `rusqlite`, base de la imagen y tamaño de trozo de subida.
