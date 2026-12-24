#!/bin/sh
# Prueba scripts/discodrilo-update.sh contra un Docker de verdad (ADR 0031): Compose,
# registro local y tres versiones de la imagen. Lo ejecuta la CI con la imagen que
# acaba de construir. Necesita sudo, systemd y los puertos 5000 y 8090 libres:
#
#   sh tests/update/run.sh discodrilo:ci
#
# Instala y quita el temporizador de systemd del equipo donde se ejecuta.

set -eu

BASE=$1
SCRIPT=$(cd "$(dirname "$0")/../.." && pwd)/scripts/discodrilo-update.sh
IMAGE=localhost:5000/discodrilo
URL=http://127.0.0.1:8090/api/v1/setup/status
WORK=$(mktemp -d)
DROPIN=/etc/systemd/system/discodrilo-update.service.d

fail() {
  echo "::error::$*"
  docker ps -a
  docker logs --tail 30 prueba 2>&1 || true
  sudo journalctl -u discodrilo-update --no-pager -n 50 || true
  exit 1
}

cleanup() {
  sudo rm -rf "$DROPIN"
  sudo sh "$SCRIPT" --uninstall prueba >/dev/null 2>&1 || true
  docker rm -f prueba prueba-nuevo prueba-anterior registro-prueba >/dev/null 2>&1 || true
  docker compose -f "$WORK/compose.yaml" down -v >/dev/null 2>&1 || true
  sudo rm -rf "$WORK"
}
trap cleanup EXIT

run_update() {
  sudo env DISCODRILO_TEST_IMAGE="$IMAGE" DISCODRILO_TEST_WAIT=20 sh "$SCRIPT" "$@"
}

# publish DOCKERFILE: nueva `latest` en el registro, sin dejarla en el equipo.
publish() {
  printf 'FROM %s\n%s\n' "$BASE" "$1" | docker build -q -t "$IMAGE:publicar" - >/dev/null
  docker tag "$IMAGE:publicar" "$IMAGE:latest"
  docker push -q "$IMAGE:latest" >/dev/null
  docker tag "$current" "$IMAGE:latest"
  docker image rm "$IMAGE:publicar" >/dev/null
}

responds() { [ "$(curl -fsS --max-time 5 "$URL")" = '{"setup_required":true}' ]; }
field() { docker inspect -f "$1" prueba; }
# Docker alterna null y false en OomKillDisable cada vez que se copia un contenedor.
host_config() { field '{{json .HostConfig}}' | sed 's/"OomKillDisable":null/"OomKillDisable":false/'; }
in_data() { docker exec prueba sh -c "cd /data/update && $1"; }

echo "== Preparación"
docker run -d --name registro-prueba -p 127.0.0.1:5000:5000 registry:2.8.3 >/dev/null
for _ in 1 2 3 4 5 6 7 8 9 10; do
  curl -fsS http://127.0.0.1:5000/v2/ >/dev/null 2>&1 && break
  sleep 1
done
docker tag "$BASE" "$IMAGE:latest"
docker push -q "$IMAGE:latest" >/dev/null
current=$(docker image inspect -f '{{.Id}}' "$IMAGE:latest")

mkdir -p "$WORK/docs"
cat >"$WORK/compose.yaml" <<EOF
name: prueba-discodrilo
services:
  discodrilo:
    image: $IMAGE:latest
    container_name: prueba
    restart: unless-stopped
    stop_grace_period: 15s
    environment:
      PUID: "1234"
      PGID: "1234"
      PORT: "8099"
      RARA: 'comillas " y \$\$ y ñ'
    ports: ["127.0.0.1:8090:8099"]
    volumes:
      - datos:/data
      - ./docs:/shares/docs:ro
    networks:
      default:
      otra:
        aliases: [archivos]
networks:
  otra:
volumes:
  datos:
EOF
docker compose -f "$WORK/compose.yaml" up -d
for _ in 1 2 3 4 5 6 7 8 9 10; do responds 2>/dev/null && break || sleep 1; done
responds || fail "La versión inicial no responde."
initial=$(host_config)

echo "== Sin versión nueva"
run_update prueba | grep "ya usa la última versión" || fail "Tenía que ser la misma imagen."

echo "== Actualización"
publish 'ENV NUEVA=si'
run_update prueba
responds || fail "La versión nueva no responde."
[ "$(field '{{.Image}}')" != "$current" ] || fail "Sigue con la imagen anterior."
[ "$(host_config)" = "$initial" ] || fail "Cambió la configuración."
docker exec prueba env >"$WORK/env"
for value in PUID=1234 PORT=8099 'RARA=comillas " y $ y ñ' NUEVA=si; do
  grep -Fxq "$value" "$WORK/env" || fail "Falta la variable $value."
done
[ "$(field '{{len .NetworkSettings.Networks}}')" = 2 ] || fail "Faltan redes."
in_data '[ -f backup/discodrilo.db ] && [ ! -e agent ] && [ ! -e result ] && [ "$(stat -c %u backup)" = 1234 ]' ||
  fail "La copia o las señales no están como deben."
[ "$(docker ps -aq --filter name=prueba | wc -l)" = 2 ] || fail "Quedaron contenedores de más."

echo "== Compose lo sigue reconociendo"
id=$(field '{{.Id}}')
docker compose -f "$WORK/compose.yaml" up -d
[ "$(field '{{.Id}}')" = "$id" ] || fail "Compose lo volvió a crear."
responds || fail "No responde después de Compose."
current=$(field '{{.Image}}')

echo "== Una versión que estropea la base de datos y no arranca"
publish 'ENTRYPOINT ["sh", "-c", "echo rota > /data/discodrilo.db; exit 1"]'
if run_update prueba; then fail "Tenía que fallar."; fi
responds || fail "No volvió la versión anterior."
[ "$(field '{{.Id}}')" = "$id" ] || fail "No es el contenedor anterior."
in_data 'grep -qx failed result' || fail "No se avisó del fallo."

echo "== Con el botón"
publish 'ENV NUEVA=otra'
sudo mkdir -p "$DROPIN"
printf '[Service]\nEnvironment=DISCODRILO_TEST_IMAGE=%s\n' "$IMAGE" | sudo tee "$DROPIN/prueba.conf" >/dev/null
run_update --install --yes prueba
in_data 'grep -qx ready agent' || fail "El script no se anunció."
docker exec -u 1234:1234 prueba sh -c 'echo install > /data/update/request'
for _ in $(seq 1 60); do
  [ "$(field '{{.Id}}' 2>/dev/null)" != "$id" ] && in_data 'grep -qx ready agent' 2>/dev/null && break
  sleep 2
done
docker exec prueba env | grep -Fxq NUEVA=otra || fail "El temporizador no actualizó."
responds || fail "No responde tras actualizar con el botón."
in_data '[ ! -e request ] && [ ! -e result ]' || fail "Quedaron señales."
run_update --uninstall prueba
if systemctl is-enabled --quiet discodrilo-update.timer 2>/dev/null; then fail "El temporizador sigue."; fi

echo "Todo correcto."
