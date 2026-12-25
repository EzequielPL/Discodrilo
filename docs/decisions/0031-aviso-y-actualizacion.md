# 0031. Aviso de versiones nuevas y actualización desde la web

- Estado: aceptada; los puntos 6–11 (actualización) quedan sin efecto por la 0032
- Fecha: 2026-12-24
- Requisitos: RF-12 (nuevo), §7; corrige ADR 0030 §5

## Contexto
Para saber si hay una versión nueva había que mirar GitHub, y para instalarla, entrar en
el servidor. Se pide un aviso dentro de Discodrilo y poder actualizar desde ahí. Un
contenedor no puede sustituirse a sí mismo: hace falta algo en el host. Montar el socket
de Docker en Discodrilo daría a quien lo comprometa el control de todo el host.

## Decisión: aviso
1. **Qué se consulta**: `releases/latest` de la API de GitHub, que no incluye borradores
   ni *prereleases*. Es la única petición que Discodrilo hace hacia fuera. No lleva
   credenciales ni datos de la instalación: GitHub ve la IP y `discodrilo/<versión>`.
   Por eso cada versión se publica también como *release* de GitHub, cuando la imagen ya
   está subida.
2. **Cuándo**: una vez al día, en la tarea de mantenimiento, y al pulsar «Buscar ahora»
   (como mucho una vez por minuto). El admin puede desactivar la consulta diaria. Sin
   internet no pasa nada: se registra y se repite a la hora siguiente.
3. **Tabla `update_check`**: una fila con el interruptor, la fecha de la última consulta
   y la última versión. El interruptor tiene que sobrevivir a los reinicios, y guardar la
   respuesta evita preguntar en cada arranque.
4. **Solo para el admin**, comprobado en el backend (`can_manage_updates`): es quien puede
   hacer algo con el aviso.
5. **HTTPS** con `ureq` (bloqueante, sin otro cliente asíncrono) sobre `rustls` y las
   raíces de `webpki-roots`: la imagen no necesita certificados del sistema. El cifrado es
   `ring`. `rustls` marca su proveedor como obsoleto por no tener algoritmos poscuánticos;
   se acepta porque aquí no viaja ningún secreto y la alternativa, `aws-lc`, pesa más y
   complica la compilación cruzada a musl.

## Decisión: actualización
6. **Un script en el host**, `scripts/discodrilo-update.sh` (sh POSIX, Linux, necesita
   root, Docker y `curl`). Ejecutado sin opciones actualiza en ese momento; no hace falta
   instalar nada. Con `--install` activa además el botón «Actualizar»: se copia en
   `/usr/local/sbin` y un temporizador de systemd (o cron) lo ejecuta cada minuto.
   `--uninstall` lo quita. Discodrilo nunca recibe el socket de Docker.
7. **Señales en `/data/update`**: Discodrilo solo crea `request`; el script escribe
   `agent` (`ready`, `pinned` o `updating`) y `result` (`failed` o `unchanged`). El script
   mira si `request` existe, nunca lo que contiene: la imagen y las órdenes están fijadas
   en él. Quien controlara Discodrilo solo podría adelantar una actualización a la versión
   oficial. El script escribe ahí con el usuario de Discodrilo, no como root.
   Las señales caducan: `agent` a los 5 minutos (30 si está actualizando) y `request` a los
   10, para que una petición olvidada no pare el servicio días después.
8. **Botón solo si sirve**: versión nueva y script en marcha. Si no, «Cómo actualizar» da
   las órdenes.
9. **Recrear el contenedor**: por la API de Docker, con la configuración que devuelve la
   propia API, así que vale igual para `docker run`, Compose y Portainer. Lo que venía por
   defecto de la imagen anterior se toma de la nueva. Antes de parar nada se compara que
   los montajes, puertos y límites sean los mismos.
10. **Vuelta atrás**: con el contenedor parado copia la base de datos a
    `/data/update/backup`, arranca la nueva y espera hasta 120 s a que responda
    `/api/v1/setup/status`. Si no responde, restaura la copia y arranca el contenedor
    anterior. El paso en que va se guarda en `/var/lib/discodrilo-update`: si el servidor
    se apaga a medias, la ejecución siguiente termina o deshace.
11. **Se niega sin tocar nada** si la imagen no es
    `ghcr.io/ezequielpl/discodrilo:latest` (una versión fija es una decisión de quien la
    puso), si `/data` u otra carpeta está en un volumen anónimo, o con `--rm`, `--link` o
    Swarm.

## Alternativas descartadas
- **Socket de Docker en el contenedor**, o Watchtower y similares: control total del host
  y un servicio auxiliar (§3 lo excluye).
- **Script solo instalado**: para quien prefiera no dejar nada en el host, basta con
  ejecutarlo.
- **Actualizar sin preguntar**: corta las subidas en curso y cambia la aplicación sin que
  nadie lo haya pedido.
- **Reemplazar el binario dentro del contenedor**: se perdería al recrearlo y la imagen
  dejaría de decir qué versión corre.

## Consecuencias
- `DISCODRILO_RELEASES_URL` sustituye la dirección de GitHub en las pruebas (ADR 0017).
- `/data` ya no contiene solo la base de datos: también `update/`, con las señales y una
  copia de la base de datos, igual de privada que ella.
- Una versión publicada en GitHub antes que su imagen da el aviso «La imagen de la versión
  nueva todavía no está publicada».
- Un solo contenedor de Discodrilo por host puede tener el botón. Docker sin root
  (*rootless*), Windows y macOS se actualizan a mano.
- El script instalado no se actualiza solo: es lo que se revisó al instalarlo. Se renueva
  ejecutando `--install` con el nuevo.
- `tests/update/run.sh` lo prueba en la CI con Docker, Compose y systemd de verdad:
  actualización, vuelta atrás con la base de datos estropeada y botón.
