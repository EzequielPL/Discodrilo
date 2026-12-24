# Discodrilo

Gestor de archivos autoalojado para las carpetas reales de tu servidor. Navega,
sube, descarga, previsualiza y organiza archivos desde el navegador, con
usuarios y permisos por carpeta, papelera de 30 días, subidas reanudables de
decenas de GB y un servidor [MCP](https://modelcontextprotocol.io) para que un
asistente como Claude trabaje con tus archivos **con tus permisos**.

Pensado para un servidor doméstico que también sirve Plex o Jellyfin: lee el
disco directamente (sin índice ni copia) y crea los archivos con el usuario,
grupo y máscara que elijas. Una sola imagen Docker (`amd64` y `arm64`, unos 19 MB descomprimida y unos 8,5 MB de descarga),
un solo proceso, sin base de datos externa. Interfaz en español, con tema claro
y oscuro según el sistema y usable en el móvil.

<p>
  <img src="docs/screenshots/explorador-oscuro.png" alt="Explorador de la carpeta Documentos en tema oscuro, con un archivo seleccionado" width="49%">
  <img src="docs/screenshots/subidas-claro.png" alt="Panel de subidas con una subida al 40 % y otra completada, en tema claro" width="49%">
  <img src="docs/screenshots/visor-oscuro.png" alt="Visor de imágenes con una foto de un atardecer, en tema oscuro" width="49%">
  <img src="docs/screenshots/papelera-claro.png" alt="Papelera con tres elementos, autor y días restantes, en tema claro" width="49%">
</p>

<details>
<summary>Más capturas: Inicio, Mi cuenta (tokens MCP) y móvil</summary>
<p>
  <img src="docs/screenshots/inicio-claro.png" alt="Inicio con las tarjetas de las carpetas Documentos, Fotos y Películas" width="49%">
  <img src="docs/screenshots/cuenta-oscuro.png" alt="Mi cuenta con el cambio de contraseña y dos tokens MCP" width="49%">
  <img src="docs/screenshots/movil-explorador-claro.png" alt="Explorador de Fotos en un teléfono" width="24%">
</p>
</details>

**Qué hace**

- Navegación con ordenación, selección múltiple y migas de pan; carpetas de miles
  de elementos (listado paginado y virtualizado).
- Subida de archivos y carpetas (botón o arrastrar y soltar), **reanudable**
  (tus 1.0), con detección de conflictos antes de transferir.
- Descarga en streaming con soporte `Range`; carpetas y selecciones como `.zip`
  generado al vuelo (sin compresión).
- Crear carpetas, renombrar, mover dentro de la misma carpeta compartida y borrar
  a la papelera.
- Previsualización de PDF, texto (hasta 1 MiB) e imágenes, con anterior/siguiente y zoom
  (botones, Ctrl + rueda, pellizco o doble clic) en PDF e imágenes.
- Búsqueda por nombre sin distinguir mayúsculas ni acentos.
- Usuarios y permisos por carpeta (`ninguno`, `ver`, `editar`) gestionados desde
  la web.
- Servidor MCP en `/mcp` con tokens personales.
- Aviso al admin cuando hay una versión nueva y, si quieres, actualización con un botón.

**Qué no hace (v1):** SMB/WebDAV, HTTPS propio, enlaces públicos, registro
abierto, reproducción de vídeo/audio, miniaturas, cuotas ni sincronización de
escritorio. Está pensado para red local o VPN (Tailscale), no para exponerse a
Internet.

## Inicio rápido

Necesitas Docker en Linux (`amd64` o `arm64`, p. ej. una Raspberry Pi de 64 bits).
También funciona en Windows con Docker Desktop: el comando para PowerShell está en
[Añadir una carpeta compartida](#añadir-una-carpeta-compartida).

```bash
docker run -d --name discodrilo \
  --restart unless-stopped --stop-timeout 15 \
  -p 8080:8080 \
  -e PUID=1000 -e PGID=1000 \
  -v /media/peliculas:/shares/peliculas \
  -v /data/archivos:/shares/archivos:ro \
  -v discodrilo-data:/data \
  ghcr.io/ezequielpl/discodrilo:latest
```

Abre `http://<ip-del-servidor>:8080`. La primera vez aparece la **bienvenida**:
crea el primer usuario, que será administrador. Después la bienvenida deja de
existir; los demás usuarios los crea el admin en «Usuarios».

Lo mismo con Docker Compose (`compose.yaml`):

```yaml
services:
  discodrilo:
    image: ghcr.io/ezequielpl/discodrilo:latest
    container_name: discodrilo
    restart: unless-stopped
    stop_grace_period: 15s
    ports:
      - "8080:8080"
    environment:
      PUID: "1000"
      PGID: "1000"
      UMASK: "002"
      TZ: Europe/Madrid
    volumes:
      - /media/peliculas:/shares/peliculas
      - /data/archivos:/shares/archivos:ro
      - discodrilo-data:/data

volumes:
  discodrilo-data:
```

```bash
docker compose up -d
docker compose logs -f discodrilo   # «shares detectados», «privilegios abandonados»…
```

Compose es opcional: todo funciona con un único `docker run`.

## Variables de entorno

| Variable | Defecto | Descripción |
|---|---|---|
| `PUID` | `1000` | Usuario dueño de los archivos y carpetas que crea Discodrilo (y de `/data`). |
| `PGID` | `1000` | Grupo dueño de lo que crea. Es el **único** grupo del proceso: `--group-add` no tiene efecto. |
| `UMASK` | `002` | Máscara de permisos, en octal (`002` → archivos `664`, carpetas `775`; `022` → `644`/`755`). |
| `PORT` | `8080` | Puerto HTTP dentro del contenedor. Para cambiar solo el del host basta `-p 9000:8080`. |
| `TZ` | `UTC` | Zona horaria de las herramientas del contenedor (`docker exec … date`). Discodrilo registra en UTC y la web muestra las fechas en la hora local del navegador. |
| `TRUSTED_PROXIES` | vacío | IP de los proxies inversos de confianza, separadas por comas (`172.17.0.1,10.0.0.2`). Solo IP sueltas, sin rangos CIDR. Ver [Detrás de un proxy inverso](#detrás-de-un-proxy-inverso). |
| `RUST_LOG` | `info,rmcp=warn` | Nivel del registro (`docker logs`). Opcional, p. ej. `debug` para diagnosticar. |

Un valor no válido (por ejemplo `UMASK=9` o `PORT=0`) impide arrancar y el motivo
queda en `docker logs`.

El contenedor debe arrancar como root (lo normal): el binario prepara `/data`,
le da `PUID:PGID` y abandona los privilegios antes de atender peticiones. No uses
`--user`; si arranca sin root, conserva ese usuario y no cambia el dueño de
`/data`.

Rutas fijas de la imagen: `/shares` (carpetas compartidas) y `/data` (base de
datos). No hay más volúmenes ni puertos.

## Carpetas compartidas

- **Cada subcarpeta de `/shares` es una carpeta compartida** («share»), con el
  nombre del directorio: `-v /srv/media/peliculas:/shares/Películas` crea el
  share «Películas». Solo cuentan los directorios; los que empiezan por `.`,
  los archivos y los symlinks del primer nivel se ignoran.
- Los shares se detectan **al arrancar**: tras añadir o quitar un montaje,
  recrea el contenedor ([paso a paso](#añadir-una-carpeta-compartida)).
- **`:ro` = solo lectura para todos**, también para el admin: nadie puede subir,
  renombrar, mover ni borrar, y esa carpeta no tiene papelera. Se detecta en el
  propio montaje, así que también vale un sistema de archivos montado en solo
  lectura en el host.
- Los **ocultos** (nombres que empiezan por `.`) no se muestran ni se pueden abrir
  por ruta directa, y no se pueden crear nombres que empiecen por `.`. Ahí vive
  `.discodrilo/`, la carpeta interna de cada share (papelera y subidas en curso).
- **Symlinks**: los que apuntan dentro del mismo share funcionan como su destino;
  los que salen del share, están rotos o apuntan a algo oculto se muestran
  **deshabilitados** y nunca se siguen (tampoco se revela su destino).
- Renombrar y mover funcionan dentro de un mismo share. Si dentro de un share hay
  otro punto de montaje, mover o enviar a la papelera entre ambos falla
  (`CROSS_DEVICE_OPERATION`): Discodrilo nunca sustituye un `rename` por copiar y
  borrar.
- Si un montaje desaparece, sus permisos se conservan: al volver a montarlo **con
  el mismo nombre**, recupera los permisos que tenía. Un share nuevo empieza sin
  acceso (`ninguno`) para todos los que no son admin.
- La pantalla de Inicio muestra en cada carpeta el permiso, si es de solo lectura
  y el espacio libre.

### Añadir una carpeta compartida

Para crear una carpeta **dentro** de una compartida no hace falta nada de esto: usa
«Nueva carpeta» en la web. Estos pasos son para que aparezca una más en Inicio, por
ejemplo «fotos».

**1. Crea la carpeta en el servidor** (si ya existe, pasa al siguiente).

Linux, con el mismo `PUID:PGID` que usa el contenedor:

```bash
sudo mkdir -p /srv/fotos
sudo chown 1000:1000 /srv/fotos
```

Windows (PowerShell); aquí no hay que ajustar permisos:

```powershell
mkdir D:\fotos
```

**2. Recrea el contenedor con un `-v` más.** Reiniciarlo no basta: Docker fija los
montajes al crearlo. Repite tu `docker run` de siempre y añade la línea nueva, con la
forma `carpeta-del-servidor:/shares/nombre-en-la-web`.

Linux:

```bash
docker stop discodrilo
docker rm discodrilo
docker run -d --name discodrilo \
  --restart unless-stopped --stop-timeout 15 \
  -p 8080:8080 \
  -e PUID=1000 -e PGID=1000 \
  -v /media/peliculas:/shares/peliculas \
  -v /srv/fotos:/shares/fotos \
  -v discodrilo-data:/data \
  ghcr.io/ezequielpl/discodrilo:latest
```

Windows (Docker Desktop, PowerShell):

```powershell
docker stop discodrilo
docker rm discodrilo
docker run -d --name discodrilo `
  --restart unless-stopped --stop-timeout 15 `
  -p 8080:8080 `
  -v 'D:\peliculas:/shares/peliculas' `
  -v 'D:\fotos:/shares/fotos' `
  -v discodrilo-data:/data `
  ghcr.io/ezequielpl/discodrilo:latest
```

Con Compose, añade la línea en `volumes` (`- /srv/fotos:/shares/fotos`, o
`- 'D:\fotos:/shares/fotos'` en Windows) y ejecuta `docker compose up -d`.

**3. Da acceso.** El admin ya la ve en Inicio. Para los demás, entra en «Usuarios»,
elige a la persona y marca `ver` o `editar` en «Permisos».

No se pierde nada al recrearlo: los archivos siguen en tus carpetas, y los usuarios y
permisos en `discodrilo-data`. Eso sí, conserva esa línea y las de las demás carpetas.

### Convivencia con Plex y Jellyfin

Discodrilo no indexa ni copia nada: lee y escribe en las mismas carpetas que ven
tus otros servicios, que detectan los cambios como cualquier otro archivo nuevo.
Para que lo que subas desde Discodrilo sea legible (o editable) por ellos:

1. Crea en el host un grupo compartido, por ejemplo `media` (GID 1001), con
   acceso a las carpetas de la biblioteca (`chgrp -R media /srv/media &&
   chmod -R g+rwX /srv/media`; con `chmod g+s` en las carpetas, lo que creen
   otros programas también hereda el grupo).
2. Arranca Discodrilo con `PGID` = ese grupo y `UMASK=002`: los archivos subidos
   serán `PUID:media` con permisos `664` (carpetas `775`).
3. Ejecuta Plex/Jellyfin con un usuario de ese grupo. Si solo deben leer la
   biblioteca, móntala `:ro` en ellos.

```yaml
services:
  discodrilo:
    image: ghcr.io/ezequielpl/discodrilo:latest
    restart: unless-stopped
    ports: ["8080:8080"]
    environment:
      PUID: "1000"
      PGID: "1001"          # grupo «media» del host
      UMASK: "002"
      TZ: Europe/Madrid
    volumes:
      - /srv/media/peliculas:/shares/Películas
      - /srv/media/series:/shares/Series
      - /srv/documentos:/shares/Documentos
      - discodrilo-data:/data

  jellyfin:
    image: jellyfin/jellyfin:latest
    restart: unless-stopped
    user: "1000:1001"       # mismo grupo; solo necesita leer
    ports: ["8096:8096"]
    volumes:
      - jellyfin-config:/config
      - jellyfin-cache:/cache
      - /srv/media/peliculas:/media/peliculas:ro
      - /srv/media/series:/media/series:ro

volumes:
  discodrilo-data:
  jellyfin-config:
  jellyfin-cache:
```

Si Discodrilo solo debe **mostrar** una biblioteca (que nadie suba ni borre desde
la web), móntala `:ro` también en Discodrilo. Si usas Plex con la imagen de
LinuxServer, pon los mismos `PUID`/`PGID` en ambos contenedores.

## Usuarios y permisos

- **Roles**: `admin` (acceso total a todas las carpetas y gestión de usuarios) y
  `usuario`. El admin crea, edita y borra usuarios, restablece contraseñas y
  asigna permisos en «Usuarios».
- **Permiso por usuario y carpeta**:

  | Permiso | Qué permite |
  |---|---|
  | `ninguno` | Nada: la carpeta no aparece y un enlace directo responde 403. |
  | `ver` | Navegar, descargar (también en ZIP), previsualizar y buscar. |
  | `editar` | Lo anterior y además subir, crear carpetas, renombrar, mover, enviar a la papelera y restaurar. |

- **El montaje `:ro` prevalece** sobre cualquier permiso, incluido el del admin.
- Las mismas reglas valen en la web, en la API REST y en el MCP, y se comprueban
  en el servidor en cada petición.
- **Último admin protegido**: no se puede borrar ni degradar al último
  administrador.
- **Bloqueo de login**: 5 intentos fallidos seguidos para un mismo usuario desde
  una misma IP bloquean esa combinación 1 minuto (la misma cuenta sigue
  funcionando desde otras IP). Los contadores están en memoria y se reinician con
  el contenedor. Detrás de un proxy, configura `TRUSTED_PROXIES` para que cuente
  la IP real del cliente.
- **Sesiones**: cookie de 30 días desde el último uso. Cambiar la propia
  contraseña cierra las demás sesiones; los tokens MCP siguen activos y se
  revocan en «Mi cuenta». Cuando el admin restablece una contraseña, se cierran
  las sesiones de ese usuario y se conservan sus tokens. Borrar un usuario revoca
  sus sesiones y tokens.
- **Nombres y contraseñas**: usuario de 1 a 64 caracteres (letras ASCII, números,
  `.`, `_` y `-`; el login no distingue mayúsculas); contraseña de 8 a 1024
  caracteres.

## Papelera

- Borrar mueve el elemento a `<share>/.discodrilo/trash`, dentro de la misma
  carpeta compartida (un `rename`, sin copiar). Ocupa espacio en ese disco hasta
  que se purga.
- Quien tiene `editar` en una carpeta ve su papelera («Papelera» en el menú, con
  todas sus carpetas juntas o una sola): ruta original, autor y días restantes, y puede
  **restaurar**. Se restaura en la ruta original, recreando las carpetas que
  falten; si ya existe algo con ese nombre, como `foto (restaurado).jpg`.
- A los **30 días** se borra definitivamente (la purga se revisa cada hora).
- Solo un **admin** puede vaciar la papelera (la de todas las carpetas o la de una), borrar definitivamente un elemento
  de ella o eliminar algo sin pasar por la papelera.
- Las carpetas de solo lectura no tienen papelera. El MCP (`delete`) también
  envía siempre a la papelera.
- No toques `.discodrilo/` a mano con el contenedor en marcha. Lo que aparezca en
  la papelera sin registro en la base de datos no se borra nunca
  automáticamente (solo se anota en el registro).

## Subidas reanudables

Las subidas usan el protocolo [tus 1.0](https://tus.io) en trozos de 8 MiB. Se
escriben en `<share>/.discodrilo/uploads` y el archivo **solo aparece con su
nombre final al completarse** (con un `rename` atómico). Si se corta la red o se
reinicia el contenedor, la subida continúa desde el último trozo confirmado;
tras cerrar el navegador, basta volver a elegir el mismo archivo. Las subidas
abandonadas se borran a las 24 h.

Los conflictos de nombre se detectan antes de transferir (reemplazar, renombrar
como `archivo (1).ext` u omitir, con «aplicar a todos»); las carpetas existentes
se fusionan. Se excluyen `.DS_Store`, `Thumbs.db`, `desktop.ini` y `._*`. El
panel de subidas muestra velocidad, tiempo restante, pausa, reintento y el motivo
de cada error (disco lleno, sin permiso, solo lectura); se puede ocultar sin parar
nada. **Transferencias** lista las que están en curso y el historial de cada usuario
(sus últimas 5000 subidas, que puede borrar).

## Servidor MCP

Discodrilo incluye un servidor [MCP](https://modelcontextprotocol.io) en `/mcp`
(mismo proceso y puerto) para que un asistente como Claude lea y gestione tus
archivos con **tus** permisos.

**Token.** En «Mi cuenta» → «Tokens MCP», crea uno (`dsc_…`). Se muestra **una
sola vez**: cópialo entonces. La lista muestra cuándo se creó y se usó por última
vez; revócalo desde la misma pantalla cuando ya no lo uses.

**Permisos.** Cada llamada se ejecuta con los permisos actuales del usuario dueño
del token, igual que en la web: quien tiene `ver` no puede modificar nada y los
montajes `ro` son de solo lectura también para el admin. Retirar un permiso o
revocar el token surte efecto en la siguiente llamada. No hay herramientas de
administración.

**Conexión.** URL `https://<tu-host>/mcp`. Úsala siempre bajo HTTPS (proxy
inverso o `tailscale serve`) o dentro de Tailscale: el token viaja en cada
petición y **no** debe cruzar Internet por HTTP plano.

Claude Code:

```bash
claude mcp add --transport http discodrilo https://<tu-host>/mcp \
  --header "Authorization: Bearer <token>"
claude mcp list   # debe mostrar «discodrilo … ✔ Connected»
```

Claude Desktop y clientes que no permiten cabeceras propias, con
[`mcp-remote`](https://www.npmjs.com/package/mcp-remote) (requiere Node) en
`claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "discodrilo": {
      "command": "npx",
      "args": [
        "-y", "mcp-remote", "https://<tu-host>/mcp",
        "--header", "Authorization:${DISCODRILO_AUTH}",
        "--no-oauth"
      ],
      "env": { "DISCODRILO_AUTH": "Bearer <token>" }
    }
  }
}
```

Sin espacios en `Authorization:${DISCODRILO_AUTH}`: Claude Desktop en Windows no
escapa los espacios de `args`, por eso el `Bearer <token>` va en `env`.
`--no-oauth` evita que `mcp-remote` intente un inicio de sesión OAuth en el
navegador si el token falla (Discodrilo no usa OAuth). Lo recomendado es una URL
`https://`; si conectas por `http://` a algo que no sea `localhost` (por ejemplo,
la IP o el nombre de Tailscale), `mcp-remote` la rechaza salvo que añadas
`"--allow-http"` a `args`.

**Herramientas.** Las rutas son relativas al share (`""` es la raíz).

| Herramienta | Qué hace |
|---|---|
| `list_shares` | Carpetas compartidas a las que tienes acceso y tu nivel (`view`/`edit`). |
| `list_dir` | Contenido de una carpeta, paginado y ordenable. |
| `search` | Busca por nombre dentro de un share (hasta 200 resultados). |
| `get_info` | Metadatos de un archivo o carpeta. |
| `read_file` | Texto UTF-8 o texto extraído de un PDF (sin OCR); archivos de hasta 1 MB. |
| `create_folder` | Crea una carpeta. |
| `rename` | Renombra un archivo o carpeta. |
| `move` | Mueve a otra carpeta del mismo share. |
| `delete` | Envía a la papelera (restaurable 30 días); nunca borra definitivamente. |
| `write_file` | Crea un archivo (texto o base64) de hasta 10 MB; reemplaza solo con `overwrite: true`. |

Las de escritura requieren `editar`. Detalles y errores en
[`docs/api/mcp.md`](docs/api/mcp.md).

## Acceso remoto con Tailscale

Discodrilo solo habla HTTP y no está pensado para Internet: **no abras el puerto
8080 en el router** ni uses `tailscale funnel`. Para usarlo fuera de casa, la
opción recomendada es [Tailscale](https://tailscale.com) instalado en el host.

**Opción A — HTTPS con `tailscale serve` (recomendada).** Activa MagicDNS y los
certificados HTTPS en la consola de Tailscale y, en el host:

```bash
tailscale serve --bg 8080
# → https://<máquina>.<tailnet>.ts.net  (solo para los dispositivos de tu tailnet)
```

`tailscale serve` termina TLS y reenvía a `localhost:8080`. Para que Discodrilo
confíe en sus cabeceras (cookie `Secure` bajo HTTPS e IP real del cliente para
el bloqueo de login), pon en `TRUSTED_PROXIES` la IP desde la que el contenedor
ve esas conexiones: con el puerto publicado por Docker suele ser la puerta de
enlace de la red del contenedor (`172.17.0.1` en la red por defecto; en Compose,
`docker network inspect <proyecto>_default` → `Gateway`). Publica entonces el
puerto solo en el host, para que nadie más llegue por esa IP:

```bash
docker run … -p 127.0.0.1:8080:8080 -e TRUSTED_PROXIES=172.17.0.1 …
```

Así el acceso es solo por `https://<máquina>.<tailnet>.ts.net`; la URL del MCP
es `https://<máquina>.<tailnet>.ts.net/mcp`.

**Opción B — Tailscale en el host, sin `serve`.** Entra con
`http://<máquina>:8080` (o la IP `100.x.y.z`) desde cualquier dispositivo de tu
tailnet. El tráfico va cifrado por el túnel de Tailscale, pero el navegador lo
ve como HTTP: la cookie no lleva `Secure` y `mcp-remote` necesita
`--allow-http`. No hace falta `TRUSTED_PROXIES`.

## Detrás de un proxy inverso

Pon la IP del proxy en `TRUSTED_PROXIES`. Solo de esas IP se aceptan
`X-Forwarded-For` (IP del cliente para el bloqueo de login), `X-Forwarded-Proto`
(cookie `Secure` bajo HTTPS) y `X-Forwarded-Host` (comprobación de origen del
login y de `/mcp`). El proxy debe enviar las tres; sin `TRUSTED_PROXIES`, se
ignoran y todo funciona, pero sin cookie `Secure` y contando los intentos de
login por la IP del proxy.

Caddy (`reverse_proxy`) envía las tres por defecto. Con nginx:

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-Host $http_host;  # conserva el puerto
    client_max_body_size 32m;     # trozos de subida de 8 MiB y MCP hasta 16 MiB
    proxy_request_buffering off;  # subidas en streaming
    proxy_buffering off;          # descargas en streaming
    proxy_read_timeout 1h;
}
```

## Comprobación de salud

La imagen no define `HEALTHCHECK` (no lanza procesos periódicos dentro del
contenedor). Para vigilarla desde fuera (Uptime Kuma, un cron, etc.):

```bash
curl -fsS http://<host>:8080/api/v1/setup/status
# {"setup_required":false}
```

Responde siempre, sin sesión ni cookies: `200` significa que el proceso está en
marcha y atendiendo HTTP (`setup_required: true` mientras no se haya creado el
primer admin). Si hace falta más detalle, mira `docker logs discodrilo`.

## Solución de problemas

- **No puedo crear, subir ni borrar en una carpeta escribible** («No se puede
  acceder a este elemento»): el usuario `PUID:PGID` no tiene permiso de
  escritura en esa carpeta del host. Comprueba el dueño y los permisos
  (`ls -ln /media/peliculas`) y ajústalos (`chown`/`chmod`) o cambia
  `PUID`/`PGID` para que coincidan.
- **La carpeta aparece como «solo lectura»**: está montada con `:ro` (o el
  sistema de archivos del host es de solo lectura); se aplica a todos, también
  al admin.
- **Una carpeta nueva no aparece**: reiniciar no añade montajes; recrea el
  contenedor con su `-v` ([paso a paso](#añadir-una-carpeta-compartida)).
- **`docker stop` corta transferencias**: dale margen con `--stop-timeout 15`
  (`stop_grace_period: 15s` en Compose). Las subidas cortadas se reanudan.

## Actualización

Las versiones se publican por tag en `ghcr.io/ezequielpl/discodrilo`: `X.Y.Z`
para cada versión y `latest` para la última versión final.

**Aviso.** Una vez al día, Discodrilo pregunta a GitHub cuál es la última versión y, si es
nueva, avisa a los admins en «Notificaciones». Es la única conexión que hace hacia fuera y
no envía datos de tus archivos ni usuarios. Se desactiva en «Ajustes».

### Con el script (Linux)

En el servidor donde está Docker:

```bash
curl -fsSLO https://raw.githubusercontent.com/EzequielPL/Discodrilo/v1.1.1/scripts/discodrilo-update.sh
sudo sh discodrilo-update.sh              # actualiza ahora
sudo sh discodrilo-update.sh --install    # opcional: activa el botón «Actualizar» en la web
```

Descarga la imagen, crea un contenedor con la misma configuración (vale para `docker run`,
Compose y Portainer), guarda una copia de la base de datos en `/data/update/backup` y los
cambia. Si la versión nueva no responde en dos minutos, vuelve sola a la anterior con sus
datos. Si tienes varios contenedores de Discodrilo, añade el nombre al final.

Con `--install` se copia en `/usr/local/sbin` y systemd (o cron) lo ejecuta como root cada
minuto, solo para ver si un admin ha pulsado «Actualizar» en Discodrilo. El contenedor no
recibe acceso a Docker: deja una señal en `/data/update` y el script instala siempre la
imagen oficial `latest`. Para ver qué ha hecho, `journalctl -u discodrilo-update` (con
cron, `/var/log/discodrilo-update.log`). Para quitarlo:

```bash
sudo sh /usr/local/sbin/discodrilo-update --uninstall
```

No cambia nada y dice por qué si el contenedor usa una versión fija en lugar de `latest`,
si `/data` no tiene un volumen con nombre ni una carpeta del host, o si se creó con `--rm`,
`--link` o Swarm. Necesita `curl` y no sirve con Docker sin root (*rootless*). El script
instalado no se actualiza solo: para renovarlo, descarga el nuevo y repite `--install`.

### A mano

```bash
docker pull ghcr.io/ezequielpl/discodrilo:latest
docker stop discodrilo && docker rm discodrilo
docker run -d --name discodrilo …            # mismo comando que al instalar

# o con Compose
docker compose pull && docker compose up -d
```

Los datos están en el volumen de `/data` y en tus carpetas, no en el contenedor:
recrearlo no pierde nada. Las **migraciones de la base de datos se aplican solas
al arrancar**. Haz antes una copia de `/data` (abajo): una versión anterior no
arranca con una base de datos ya migrada por otra más nueva, así que para volver
atrás hay que restaurar la copia. Para no actualizar sin querer, fija una versión
(`ghcr.io/ezequielpl/discodrilo:1.2.3`) en lugar de `latest`.

`docker stop` es seguro: Discodrilo deja de aceptar conexiones, espera a las
peticiones en curso unos segundos y cierra la base de datos. Las subidas cortadas
se reanudan después.

## Copia de seguridad

`/data` contiene la base de datos SQLite (`discodrilo.db` y, mientras funciona,
`discodrilo.db-wal` y `discodrilo.db-shm`) y la carpeta `update/`, con las señales del
script de actualización y la copia de la base de datos que hace antes de actualizar.
Guarda usuarios y hashes de contraseñas, permisos, sesiones, hashes de los tokens MCP y
los registros de la papelera y de las subidas en curso. Trátala como algo privado.

**No** contiene tus archivos: lo que hay en `/shares` (incluidas la papelera y
las subidas en curso de cada `.discodrilo/`) se copia aparte, con tu sistema de
copias habitual.

La copia segura se hace **con el contenedor parado** (copiar la base de datos en
marcha puede dar una copia inconsistente):

```bash
docker stop discodrilo
docker run --rm --volumes-from discodrilo -v "$PWD":/backup alpine \
  tar czf /backup/discodrilo-data-$(date +%F).tar.gz -C /data .
docker start discodrilo
```

Si `/data` es una carpeta del host (`-v /srv/discodrilo:/data`), basta
`docker stop discodrilo && cp -a /srv/discodrilo /copias/discodrilo-$(date +%F) &&
docker start discodrilo`. Copia siempre la carpeta entera: los archivos `-wal` y
`-shm` forman parte de la base de datos.

**Restaurar:**

```bash
docker stop discodrilo
docker run --rm --volumes-from discodrilo -v "$PWD":/backup alpine \
  sh -c 'rm -rf /data/* && tar xzf /backup/discodrilo-data-AAAA-MM-DD.tar.gz -C /data'
docker start discodrilo
```

Al arrancar, Discodrilo vuelve a dar `/data` a `PUID:PGID` y concilia la
papelera y las subidas con lo que hay en disco.

Para volver a la versión anterior a la última actualización hecha con el script, para el
contenedor, sustituye `discodrilo.db*` por los de `/data/update/backup` y créalo de nuevo
con la versión anterior (`ghcr.io/ezequielpl/discodrilo:X.Y.Z`).

## Desarrollo local

Requisitos: Rust estable (ver `rust-toolchain.toml`), Node 22.

```
backend/      Rust (axum, tokio, sqlx) — API REST, MCP y SPA embebida en un binario
frontend/     React + Vite + TypeScript + Tailwind
docs/         Requisitos, arquitectura, contratos (api/), decisiones (decisions/)
scripts/      Script de actualización para el host
tests/        End-to-end (Playwright), script de actualización y aceptación
.github/      CI y publicación en GHCR
```

El backend embebe `frontend/dist` al compilar: genera el frontend antes
(`cd frontend && npm install && npm run build`) o crea un `frontend/dist/index.html`
vacío, como hace la CI.

```bash
# Backend. DISCODRILO_SHARES_DIR y DISCODRILO_DATA_DIR sustituyen a /shares y
# /data; solo existen para desarrollo y pruebas, como DISCODRILO_RELEASES_URL (la
# dirección donde se consulta la última versión).
mkdir -p dev-data/shares/demo dev-data/data
DISCODRILO_SHARES_DIR=./dev-data/shares DISCODRILO_DATA_DIR=./dev-data/data \
  cargo run -p discodrilo

# Frontend con recarga en caliente (reenvía /api y /mcp a :8080)
cd frontend
npm install
npm run dev
```

Fuera de Linux no se cambia de usuario ni se aplican `PUID`/`PGID`/`UMASK`, y el
espacio libre no se muestra; los montajes de solo lectura y los symlinks solo se
prueban de verdad en Linux.

**Pruebas** (las mismas que la CI):

```bash
cargo fmt --all --check
cargo clippy --locked --workspace --all-targets -- -D warnings
cargo test --locked --workspace
(cd frontend && npm run lint && npm run typecheck && npm test)
```

**End-to-end** (Playwright, solo Chromium, contra el binario real con shares
temporales): compila el frontend (`npm run build`) y el backend
(`cargo build -p discodrilo`) y ejecuta
`cd tests/e2e && npm ci && npx playwright install chromium && npm test`.
Detalles en [`tests/e2e/README.md`](tests/e2e/README.md).

**Script de actualización**: `sh tests/update/run.sh IMAGEN` lo prueba con Docker, Compose
y systemd de verdad. Está pensado para la CI: instala y quita el temporizador del equipo.

**Capturas de este README.** Se generan con Playwright sobre la aplicación real
con datos de ejemplo (shares «Películas», «Documentos» y «Fotos», admin `ana`):

```bash
(cd frontend && npm run build) && cargo build -p discodrilo
cd tests/e2e && npm run capturas     # escribe docs/screenshots/*.png
```

El script está en `tests/e2e/capturas/` (`preparar.ts` crea los datos y arranca
el servidor; `pantallas.capturas.ts` hace las capturas en claro y oscuro,
escritorio 1280×800 y teléfono). Para el procedimiento de aceptación sobre la
imagen, ver [`tests/acceptance/README.md`](tests/acceptance/README.md).

## Publicación de versiones

1. Comprueba que la CI está en verde en `main`.
2. Crea y sube un tag `vX.Y.Z`:

   ```bash
   git tag v1.2.3
   git push origin v1.2.3
   ```

3. El workflow **Release** repite las comprobaciones de la CI y publica la imagen
   `linux/amd64` y `linux/arm64` en `ghcr.io/ezequielpl/discodrilo` con las
   etiquetas `1.2.3` y `latest`.
4. Cuando termine, publica la versión en GitHub → Releases → «Draft a new release» con ese
   tag. Sin este paso las instalaciones no se enteran de que hay una versión nueva; antes
   de que esté la imagen, avisarían de algo que aún no se puede instalar.

Un tag con guion (`v1.3.0-rc1`) es una prerelease: publica `1.3.0-rc1` pero **no
mueve `latest`**; si la publicas en Releases, márcala como «pre-release» para que no se
avise. Tras la
primera publicación, revisa en GitHub → Packages que el paquete sea público si
quieres que se pueda descargar sin iniciar sesión.

## Documentación

- [Arquitectura](docs/ARCHITECTURE.md)
- [API REST (OpenAPI)](docs/api/openapi.yaml) · [MCP](docs/api/mcp.md)
- [Pruebas](docs/TESTING.md)

## Licencia

[MIT](LICENSE). Los iconos de tipo de archivo son Material Icons de Google
([Apache 2.0](docs/licenses/material-icons.txt)).
