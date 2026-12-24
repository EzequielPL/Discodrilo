#!/bin/sh
# Actualiza el contenedor de Discodrilo a la última versión publicada (ADR 0031).
#
#   sudo sh discodrilo-update.sh [CONTENEDOR]              actualiza ahora
#   sudo sh discodrilo-update.sh --install [CONTENEDOR]    activa el botón «Actualizar»
#   sudo sh discodrilo-update.sh --uninstall [CONTENEDOR]  lo desactiva
#
# Se ejecuta en el host (Linux, con Docker y curl), nunca dentro del contenedor.
# Descarga la imagen, crea un contenedor igual que el actual, guarda una copia de la
# base de datos y los cambia. Si la versión nueva no responde, vuelve a la anterior.
#
# Con --install, una vez por minuto mira si un admin ha pulsado «Actualizar»: solo si
# existe el archivo /data/update/request, nunca lo que contiene. La imagen y las
# órdenes están fijadas aquí; desde Discodrilo no se pueden cambiar.

set -u
umask 077
PATH="${PATH:-/usr/bin:/bin}:/usr/local/bin:/usr/local/sbin:/usr/sbin:/sbin"
export PATH

# Las dos variables DISCODRILO_TEST_* solo las usan las pruebas (tests/update).
IMAGE=${DISCODRILO_TEST_IMAGE:-ghcr.io/ezequielpl/discodrilo}
ROOT=${DISCODRILO_TEST_ROOT:-}
BIN=$ROOT/usr/local/sbin/discodrilo-update
STATE_DIR=$ROOT/var/lib/discodrilo-update
RUN_DIR=$ROOT/run
UNIT_DIR=$ROOT/etc/systemd/system
UNIT=discodrilo-update
CRON_MARK='# discodrilo-update'
# Lo que se espera a que responda un contenedor recién arrancado, en segundos.
READY_LIMIT=${DISCODRILO_TEST_WAIT:-120}

MODE=update
YES=
NAME=
# Contenedor actual y nuevo (identificadores), imagen actual y dueño de /data.
OLD=
NEW=
OLD_IMAGE=
OWNER=
# prepared: la base de datos sigue intacta. switched: hay copia y puede que la nueva
# ya la haya tocado. confirmed: la nueva responde.
PHASE=
UPDATING=
LOCK=
WORK=

say() { printf '%s\n' "$*"; }

die() {
  printf 'Error: %s\n' "$*" >&2
  exit 1
}

usage() {
  sed -n '2,/^$/s/^# \{0,1\}//p' "$0"
}

# --- Docker ---------------------------------------------------------------------

get() { docker container inspect -f "$2" "$1" 2>/dev/null; }
get_image() { docker image inspect -f "$2" "$1" 2>/dev/null; }

is_running() { [ "$(get "$1" '{{.State.Running}}')" = true ]; }

# POST a la API de Docker con el cuerpo de la entrada estándar: así las variables de
# entorno del contenedor no aparecen en la lista de procesos. Es la única forma de
# crear un contenedor con la configuración exacta de otro.
api() {
  curl -sS --noproxy '*' --unix-socket "$SOCKET" -X POST \
    -H 'Content-Type: application/json' --data-binary @- \
    -w '\n%{http_code}' "http://localhost/v$API$1" 2>&1
}

api_ok() { case $(printf '%s\n' "$1" | tail -n 1) in 2??) ;; *) return 1 ;; esac; }
api_error() { printf '%s\n' "$1" | sed '$d'; }

connect_docker() {
  command -v docker >/dev/null 2>&1 || die "no se encuentra «docker»."
  command -v curl >/dev/null 2>&1 || die "no se encuentra «curl»."
  host=${DOCKER_HOST:-$(docker context inspect -f '{{.Endpoints.docker.Host}}' 2>/dev/null)}
  case ${host:-unix://} in
    unix://*) SOCKET=${host#unix://} ;;
    *) die "Docker no está en este equipo ($host). Ejecuta el script en el servidor." ;;
  esac
  SOCKET=${SOCKET:-/var/run/docker.sock}
  API=$(docker version -f '{{.Server.APIVersion}}' 2>/dev/null) || API=
}

# --- Señales para la página -----------------------------------------------------

# Órdenes dentro del contenedor con el usuario de Discodrilo, no como root: esa
# carpeta la escribe también Discodrilo.
inside() {
  target=$1
  shift
  docker exec -u "$OWNER" "$target" sh -c "$@" 2>/dev/null
}

find_owner() {
  OWNER=$(docker exec "$1" stat -c %u:%g /data/discodrilo.db 2>/dev/null)
  case $OWNER in
    *[!0-9:]* | :* | *: | '') OWNER= && return 1 ;;
  esac
}

# signal CONTENEDOR ARCHIVO TEXTO
signal() {
  inside "$1" 'mkdir -p /data/update && cd /data/update &&
    printf "%s\n" "$2" >".$1.tmp" && mv -f ".$1.tmp" "$1"' sh "$2" "$3"
}

# Fin de la actualización: el script sigue atento solo si está instalado.
signal_idle() {
  if [ -e "$BIN" ]; then
    signal "$1" agent ready
  else
    inside "$1" 'rm -f /data/update/agent'
  fi
}

# --- Copia de la base de datos --------------------------------------------------

# Con el contenedor parado: un contenedor de usar y tirar, sin red, con la imagen
# que ya se tenía y el usuario de Discodrilo.
on_data() {
  docker run --rm --network none --security-opt label=disable -u "$OWNER" \
    --volumes-from "$OLD" --entrypoint sh "$OLD_IMAGE" -c "cd /data && $1"
}

backup() {
  on_data 'mkdir -p update && rm -rf update/backup.tmp && mkdir update/backup.tmp &&
    cp -p discodrilo.db* update/backup.tmp/ &&
    rm -rf update/backup && mv update/backup.tmp update/backup'
}

restore() {
  on_data '[ -f update/backup/discodrilo.db ] && rm -f discodrilo.db* &&
    cp -p update/backup/discodrilo.db* .'
}

# --- Estado en disco: permite acabar o deshacer si el equipo se apaga a medias ----

save_state() {
  PHASE=$1
  state="$PHASE $OLD $NEW $OLD_IMAGE $OWNER"
  printf '%s\n' "$state" >"$STATE_DIR/$NAME.tmp" && mv -f "$STATE_DIR/$NAME.tmp" "$STATE_DIR/$NAME.state"
}

clear_state() {
  PHASE=
  rm -f "$STATE_DIR/$NAME.state"
}

wait_ready() {
  limit=$(($(date +%s) + READY_LIMIT))
  while :; do
    # PORT es el del contenedor.
    docker exec "$1" sh -c \
      'wget -q -T 3 -O /dev/null "http://127.0.0.1:${PORT:-8080}/api/v1/setup/status"' \
      >/dev/null 2>&1 && return 0
    case $(get "$1" '{{.State.Status}}') in
      running | restarting) ;;
      *) return 1 ;;
    esac
    [ "$(date +%s)" -lt "$limit" ] || return 1
    sleep 2
  done
}

# La nueva funciona: se queda, y se borran el contenedor y la imagen anteriores.
finish() {
  save_state confirmed
  docker rm "$OLD" >/dev/null 2>&1
  # Si la imagen tiene otra etiqueta, la puso alguien: no se borra.
  [ "$(get_image "$OLD_IMAGE" '{{len .RepoTags}}')" = 0 ] &&
    docker image rm "$OLD_IMAGE" >/dev/null 2>&1
  inside "$NEW" 'rm -f /data/update/result'
  signal_idle "$NEW"
  clear_state
}

rollback() {
  say "Volviendo a la versión anterior…"
  docker rm -f "$NEW" >/dev/null 2>&1
  # Con Docker caído o la nueva todavía viva no se toca la base de datos.
  if ! docker version >/dev/null 2>&1 || get "$NEW" '{{.Id}}' >/dev/null; then
    return 1
  fi
  if ! get "$OLD" '{{.Id}}' >/dev/null; then
    say "El contenedor anterior ya no existe."
    clear_state
    return 1
  fi
  if ! is_running "$OLD"; then
    if [ "$PHASE" = switched ]; then
      restore || return 1
      # Ya restaurada: repetirlo borraría lo que se guarde a partir de ahora.
      save_state prepared
    fi
    [ "$(get "$OLD" '{{.Name}}')" = "/$NAME" ] || docker rename "$OLD" "$NAME" || return 1
    docker start "$OLD" >/dev/null || return 1
  elif [ "$(get "$OLD" '{{.Name}}')" != "/$NAME" ]; then
    docker rename "$OLD" "$NAME" || return 1
  fi
  wait_ready "$OLD" || return 1
  signal "$OLD" result failed
  signal_idle "$OLD"
  clear_state
  say "Discodrilo sigue en la versión anterior."
}

recover() {
  [ -f "$STATE_DIR/$NAME.state" ] || return 0
  read -r PHASE OLD NEW OLD_IMAGE OWNER <"$STATE_DIR/$NAME.state"
  say "La actualización anterior de «$NAME» quedó a medias."
  case $PHASE in
    confirmed) finish ;;
    switched) if wait_ready "$NEW"; then finish; else undo; fi ;;
    *) undo ;;
  esac
  PHASE=
}

undo() {
  rollback && return
  PHASE=
  die "no se pudo volver a la versión anterior. Revisa «docker ps -a» y «docker logs $NAME».
La copia de la base de datos está en /data/update/backup."
}

on_exit() {
  code=$?
  trap '' INT TERM HUP PIPE
  trap - EXIT
  case $PHASE in
    prepared | switched) (undo) ;;
    confirmed) finish ;;
    *)
      if [ -n "$UPDATING" ]; then
        signal "$OLD" result failed
        signal_idle "$OLD"
      fi
      ;;
  esac
  [ -z "$WORK" ] || rm -rf "$WORK"
  [ -z "$LOCK" ] || rm -f "$LOCK"
  exit "$code"
}

# Un enlace simbólico se crea de una vez y ya lleva dentro el proceso que lo tiene.
lock() {
  tries=0
  while ! ln -s "$$" "$RUN_DIR/$UNIT-$NAME.lock" 2>/dev/null; do
    pid=$(readlink "$RUN_DIR/$UNIT-$NAME.lock")
    if [ -n "$pid" ] && ! grep -q "$UNIT" "/proc/$pid/cmdline" 2>/dev/null; then
      rm -f "$RUN_DIR/$UNIT-$NAME.lock"
    fi
    tries=$((tries + 1))
    if [ "$tries" -gt 15 ]; then
      [ "$MODE" = check ] && exit 0
      die "ya hay una actualización de «$NAME» en marcha."
    fi
    [ "$tries" -lt 3 ] || sleep 1
  done
  LOCK=$RUN_DIR/$UNIT-$NAME.lock
}

# --- Comprobaciones -------------------------------------------------------------

find_container() {
  [ -z "$NAME" ] || return 0
  found=$(docker ps --filter label=org.opencontainers.image.title=Discodrilo --format '{{.Names}}')
  # A medias puede no haber ninguno en marcha.
  [ -n "$found" ] ||
    found=$(cd "$STATE_DIR" 2>/dev/null && for file in *.state; do
      [ -f "$file" ] && printf '%s\n' "${file%.state}"
    done)
  case $(printf '%s' "$found" | grep -c .) in
    0) die "no hay ningún contenedor de Discodrilo en marcha. Si tiene otro nombre: $0 NOMBRE" ;;
    1) NAME=$found ;;
    *) die "hay varios contenedores de Discodrilo; di cuál: $0 NOMBRE
$found" ;;
  esac
}

is_latest() { [ "$1" = "$IMAGE" ] || [ "$1" = "$IMAGE:latest" ]; }

# Deja en OLD el contenedor en marcha, o termina si no se puede recrear igual.
check_container() {
  OLD=$(get "$NAME" '{{.Id}}') || die "no existe el contenedor «$NAME»."
  is_running "$OLD" || die "el contenedor «$NAME» está parado. Arráncalo antes."
  REF=$(get "$OLD" '{{.Config.Image}}')
  is_latest "$REF" || die "«$NAME» usa la imagen $REF, no $IMAGE:latest.
Cámbiala donde lo configuraste y vuelve a crearlo."
  [ "$(get "$OLD" '{{.HostConfig.AutoRemove}}')" = false ] ||
    die "«$NAME» se creó con --rm: al pararlo se borraría. Vuelve a crearlo sin esa opción."
  [ -z "$(get "$OLD" '{{index .Config.Labels "com.docker.swarm.service.id"}}')" ] ||
    die "«$NAME» es de un servicio de Swarm: actualízalo con «docker service update»."
  [ "$(get "$OLD" '{{len .HostConfig.Links}}')" = 0 ] ||
    die "«$NAME» usa --link, que no se puede copiar. Actualízalo a mano."
  volumes=$(get "$OLD" '{{range .Mounts}}{{if eq (print .Type) "volume"}}{{.Name}} {{.Destination}}{{println}}{{end}}{{end}}')
  anonymous=$(printf '%s\n' "$volumes" | sed -n 's/^[0-9a-f]\{64\} //p')
  [ -z "$anonymous" ] || die "estas carpetas de «$NAME» no tienen un volumen con nombre ni una carpeta del host:
$anonymous
Sus datos se perderían al recrearlo. Sigue «Copia de seguridad» del README y monta /data."
  find_owner "$OLD" || die "no se encuentra la base de datos de «$NAME» en /data."
  OLD_IMAGE=$(get "$OLD" '{{.Image}}')
}

# --- Contenedor nuevo, igual que el actual -----------------------------------------

# Une líneas con comas.
commas() { awk 'NR > 1 { printf "," } { printf "%s", $0 }'; }

# Líneas del contenedor que no vienen de su imagen: los valores por defecto los pone
# la imagen nueva.
own_lines() {
  get "$OLD" "$1" | sed '/^$/d' >"$WORK/container"
  get_image "$OLD_IMAGE" "$1" | sed '/^$/d' >"$WORK/image"
  grep -Fxv -f "$WORK/image" "$WORK/container"
}

# Campos que solo se copian si se cambiaron respecto a la imagen.
changed_fields() {
  for field in "$@"; do
    value=$(get "$OLD" "{{json .Config.$field}}")
    [ "$value" = "$(get_image "$OLD_IMAGE" "{{json .Config.$field}}")" ] ||
      printf ',"%s":%s' "$field" "$value"
  done
}

# Redes del contenedor, una por línea y separadas por tabuladores: nombre, si es la
# principal y su configuración. Las de serie (bridge, host, none) no llevan.
networks() {
  short=$(printf '%.12s' "$OLD")
  mode=$(get "$OLD" '{{.HostConfig.NetworkMode}}')
  tab=$(printf '\t')
  get "$OLD" '{{range $name, $e := .NetworkSettings.Networks}}{{$name}}{{"\t"}}{{json $e.NetworkID}}{{"\t"}}{{json $e.IPAMConfig}}{{"\t"}}{{json $e.Links}}{{"\t"}}{{json $e.Aliases}}{{"\t"}}{{json $e.DriverOpts}}{{"\t"}}{{json $e.MacAddress}}{{"\t"}}{{json $e.IPAddress}}{{"\t"}}{{json $e}}{{println}}{{end}}' |
    while IFS=$tab read -r network id ipam links aliases options mac ip all; do
      case $network in '' | bridge | host | none) continue ;; esac
      main=no
      if [ "$network" = "$mode" ] || [ "$id" = "\"$mode\"" ]; then main=yes; fi
      # Docker añade como alias el identificador del contenedor viejo.
      aliases=$(printf '%s' "$aliases" | sed "s/\"$short\",\{0,1\}//;s/,]/]/")
      config="\"IPAMConfig\":$ipam,\"Links\":$links,\"Aliases\":$aliases,\"DriverOpts\":$options"
      # La MAC se conserva salvo si Docker la sacó de la IP: con otra IP podría chocar.
      derived=$(printf '%s' "$ip" | awk -F '[".]' \
        'NF == 6 { printf "\"02:42:%02x:%02x:%02x:%02x\"", $2, $3, $4, $5 }')
      case $mac in
        '""' | null | "$derived") ;;
        *) config="$config,\"MacAddress\":$mac" ;;
      esac
      # No existe en versiones antiguas de Docker.
      priority=$(printf '%s' "$all" | sed -n 's/.*"GwPriority":\(-\{0,1\}[1-9][0-9]*\).*/\1/p')
      [ -z "$priority" ] || config="$config,\"GwPriority\":$priority"
      printf '%s\t%s\t{%s}\n' "$network" "$main" "$config"
    done
}

container_body() {
  env=$(own_lines '{{range .Config.Env}}{{json .}}{{println}}{{end}}' | commas)
  # Compose compara esta etiqueta para saber si debe recrear el contenedor.
  labels=$(own_lines '{{range $key, $value := .Config.Labels}}{{json $key}}:{{json $value}}{{println}}{{end}}' |
    sed "s/^\(\"com.docker.compose.image\":\).*/\1\"$NEW_IMAGE\"/" | commas)
  # El nombre de host por defecto es el identificador, que cambia.
  hostname=$(get "$OLD" '{{json .Config.Hostname}}')
  [ "$hostname" != "\"$(printf '%.12s' "$OLD")\"" ] || hostname='""'

  printf '{"Image":"%s","Env":[%s],"Labels":{%s},"Hostname":%s' "$REF" "$env" "$labels" "$hostname"
  get "$OLD" ',"Domainname":{{json .Config.Domainname}},"Tty":{{json .Config.Tty}},"OpenStdin":{{json .Config.OpenStdin}},"StdinOnce":{{json .Config.StdinOnce}},"StopTimeout":{{json .Config.StopTimeout}},"HostConfig":{{json .HostConfig}}'
  changed_fields User Cmd Entrypoint WorkingDir ExposedPorts Volumes StopSignal Healthcheck
  main=$(awk -F '\t' '$2 == "yes" { print $3; exit }' "$WORK/networks")
  [ -z "$main" ] ||
    printf ',"NetworkingConfig":{"EndpointsConfig":{%s:%s}}' "$(get "$OLD" '{{json .HostConfig.NetworkMode}}')" "$main"
  printf '}'
}

# Montajes, puertos y límites de un contenedor, para compararlos: un dato por línea.
# Sin los vacíos, que Docker escribe de varias formas: OomKillDisable pasa de null a
# false, y al revés, cada vez que se crea un contenedor copiando otro.
settings() {
  get "$1" '{{json .HostConfig}}' | sed -E 's/"[A-Za-z]+":(null|false|""|\[\]|\{\}),?//g' | tr ',' '\n'
  get "$1" '{{range .Mounts}}"Mounts": {{.Type}} {{.Source}} {{.Destination}} {{.RW}}{{println}}{{end}}' | sort
}

create_new() {
  # Resto de un intento cortado justo al crearlo.
  if [ "$(get "$NAME-nuevo" '{{.State.Status}}')" = created ]; then
    docker rm "$NAME-nuevo" >/dev/null 2>&1
  fi
  for other in "$NAME-nuevo" "$NAME-anterior"; do
    get "$other" '{{.Id}}' >/dev/null && die "ya existe un contenedor «$other». Bórralo o cámbiale el nombre."
  done
  networks >"$WORK/networks"
  answer=$(container_body | api "/containers/create?name=$NAME-nuevo")
  NEW=$(printf '%s' "$answer" | sed -n 's/.*"Id":"\([0-9a-f]\{64\}\)".*/\1/p')
  if ! api_ok "$answer" || [ -z "$NEW" ]; then
    die "no se pudo crear el contenedor nuevo:
$(api_error "$answer")"
  fi
  save_state prepared || die "no se puede escribir en $STATE_DIR."
  while IFS=$(printf '\t') read -r network main config; do
    [ "$main" = no ] || continue
    answer=$(printf '{"Container":"%s","EndpointConfig":%s}' "$NEW" "$config" | api "/networks/$network/connect")
    api_ok "$answer" || die "no se pudo conectar a la red «$network»:
$(api_error "$answer")"
  done <"$WORK/networks"
  # Antes de parar nada: el nuevo tiene que tener los mismos montajes, puertos y límites.
  settings "$OLD" >"$WORK/old"
  settings "$NEW" >"$WORK/new"
  if ! cmp -s "$WORK/old" "$WORK/new"; then
    # Solo los nombres: los valores pueden llevar claves.
    fields=$({ grep -Fxv -f "$WORK/old" "$WORK/new"; grep -Fxv -f "$WORK/new" "$WORK/old"; } |
      sed -n 's/^[^"]*"\([A-Za-z]*\)":.*/\1/p' | sort -u | tr '\n' ' ')
    die "el contenedor nuevo no quedó igual que el actual (${fields% }). Actualízalo a mano."
  fi
}

# --- Órdenes ----------------------------------------------------------------------

update() {
  check_container
  mkdir "$WORK" || die "no se puede escribir en $RUN_DIR."
  UPDATING=yes
  signal "$OLD" agent updating || die "no se puede escribir en /data/update."
  inside "$OLD" 'rm -f /data/update/request /data/update/result'

  say "Descargando $REF…"
  if [ "$MODE" = check ]; then docker pull -q "$REF" >/dev/null; else docker pull "$REF"; fi ||
    die "no se pudo descargar la imagen. No se ha cambiado nada."
  NEW_IMAGE=$(get_image "$REF" '{{.Id}}')
  if [ "$NEW_IMAGE" = "$OLD_IMAGE" ]; then
    signal "$OLD" result unchanged
    signal_idle "$OLD"
    UPDATING=
    say "«$NAME» ya usa la última versión."
    return
  fi

  create_new
  say "Parando «$NAME»…"
  docker stop -t 15 "$OLD" >/dev/null || die "no se pudo parar."
  say "Guardando una copia de la base de datos…"
  backup || die "no se pudo guardar la copia."
  save_state switched || die "no se puede escribir en $STATE_DIR."
  docker rename "$OLD" "$NAME-anterior" && docker rename "$NEW" "$NAME" || die "no se pudo cambiar el nombre."
  say "Arrancando la versión nueva…"
  docker start "$NEW" >/dev/null || die "la versión nueva no arranca."
  if ! wait_ready "$NEW"; then
    docker logs --tail 20 "$NEW" 2>&1
    die "la versión nueva no responde."
  fi
  finish
  UPDATING=
  say "«$NAME» está actualizado. La copia anterior está en /data/update/backup."
}

# Cada minuto: dice a la página que el script está ahí y mira si hay una petición.
check() {
  OLD=$(get "$NAME" '{{.Id}}') && is_running "$OLD" && find_owner "$OLD" || return 0
  if ! is_latest "$(get "$OLD" '{{.Config.Image}}')"; then
    signal "$OLD" agent pinned
    return 0
  fi
  signal "$OLD" agent ready || return 0
  # Una petición vieja ya se dio por fallida en la página: no se atiende por sorpresa.
  [ -n "$(inside "$OLD" 'find /data/update/request -mmin -10')" ] || return 0
  say "Un admin ha pedido actualizar «$NAME»."
  update
}

has_systemd() { [ -d "$RUN_DIR/systemd/system" ] && command -v systemctl >/dev/null 2>&1; }

without_cron_line() { crontab -l 2>/dev/null | grep -Fv "$CRON_MARK"; }

install_script() {
  [ -f "$0" ] && grep -q "^UNIT=$UNIT\$" "$0" || die "descarga el script y ejecútalo desde el archivo."
  check_container
  say "Se va a activar el botón «Actualizar» de Discodrilo:"
  say "  - Copia este script en $BIN."
  say "  - Lo ejecuta como root cada minuto para ver si un admin lo ha pulsado."
  say "  - Solo puede actualizar el contenedor «$NAME» a $IMAGE:latest."
  say "Para quitarlo: sudo sh $BIN --uninstall $NAME"
  if [ -z "$YES" ]; then
    printf '¿Continuar? [s/N] '
    read -r answer || answer=
    case $answer in s | S | si | SI | Si | sí | Sí | SÍ | y | Y) ;; *) die "cancelado." ;; esac
  fi

  mkdir -p "$(dirname "$BIN")" && cat "$0" >"$BIN.tmp" && chmod 755 "$BIN.tmp" && mv -f "$BIN.tmp" "$BIN" ||
    die "no se puede escribir en $BIN."
  if has_systemd; then
    # notice: sin los «Starting/Finished» de cada minuto en el registro.
    cat >"$UNIT_DIR/$UNIT.service" <<EOF
[Unit]
Description=Actualiza Discodrilo si un admin lo ha pedido
After=docker.service

[Service]
Type=oneshot
ExecStart=/bin/sh $BIN --check $NAME
KillMode=mixed
TimeoutStopSec=5min
SyslogLevel=notice
LogLevelMax=notice
EOF
    cat >"$UNIT_DIR/$UNIT.timer" <<EOF
[Unit]
Description=Mira cada minuto si hay que actualizar Discodrilo

[Timer]
OnCalendar=minutely
AccuracySec=5s

[Install]
WantedBy=timers.target
EOF
    chmod 644 "$UNIT_DIR/$UNIT.service" "$UNIT_DIR/$UNIT.timer"
    systemctl daemon-reload && systemctl enable --now "$UNIT.timer" || die "systemd no pudo activar $UNIT.timer."
  elif command -v crontab >/dev/null 2>&1; then
    {
      without_cron_line
      printf '* * * * * /bin/sh %s --check %s >>/var/log/%s.log 2>&1 %s\n' "$BIN" "$NAME" "$UNIT" "$CRON_MARK"
    } | crontab - || die "no se pudo añadir la tarea a cron."
  else
    say "No hay systemd ni crontab. Programa tú esta orden cada minuto, como root:"
    say "  /bin/sh $BIN --check $NAME"
  fi
  signal "$OLD" agent ready
  say "Listo. El botón aparecerá en Discodrilo cuando haya una versión nueva."
}

uninstall_script() {
  if has_systemd && [ -e "$UNIT_DIR/$UNIT.timer" ]; then
    systemctl disable --now "$UNIT.timer"
    rm -f "$UNIT_DIR/$UNIT.service" "$UNIT_DIR/$UNIT.timer"
    systemctl daemon-reload
  fi
  if command -v crontab >/dev/null 2>&1 && crontab -l 2>/dev/null | grep -Fq "$CRON_MARK"; then
    without_cron_line | crontab -
  fi
  rm -f "$BIN"
  rmdir "$STATE_DIR" 2>/dev/null
  if OLD=$(get "$NAME" '{{.Id}}') && is_running "$OLD" && find_owner "$OLD"; then
    signal_idle "$OLD"
  fi
  say "El botón «Actualizar» está desactivado. Discodrilo sigue igual."
}

main() {
  while [ $# -gt 0 ]; do
    case $1 in
      --install) MODE=install ;;
      --uninstall) MODE=uninstall ;;
      --check) MODE=check ;;
      --yes | -y) YES=yes ;;
      --help | -h) usage && exit 0 ;;
      -*) die "opción desconocida: $1. Mira la ayuda con --help." ;;
      *)
        [ -z "$NAME" ] || die "solo se puede actualizar un contenedor cada vez."
        NAME=${1#/}
        ;;
    esac
    shift
  done
  case $NAME in *[!A-Za-z0-9_.-]*) die "nombre de contenedor no válido: $NAME" ;; esac
  [ "$(uname -s)" = Linux ] || die "este script es para Linux. En otros sistemas, actualiza a mano (README)."
  [ -n "$ROOT" ] || [ "$(id -u)" = 0 ] || die "ejecútalo con sudo."

  connect_docker
  if [ -z "$API" ]; then
    # Docker reiniciándose: ya se mirará el minuto que viene.
    [ "$MODE" = check ] && exit 0
    die "Docker no responde."
  fi
  if [ "$MODE" = check ] && [ -z "$NAME" ]; then die "falta el nombre del contenedor."; fi
  find_container
  mkdir -p "$STATE_DIR" || die "no se puede escribir en $STATE_DIR."
  trap on_exit EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM HUP
  trap '' PIPE
  lock
  # Puede quedar de una ejecución matada.
  WORK=$RUN_DIR/$UNIT-$NAME.tmp
  rm -rf "$WORK"
  recover
  case $MODE in
    update) update ;;
    check) check ;;
    install) install_script ;;
    uninstall) uninstall_script ;;
  esac
}

main "$@"
