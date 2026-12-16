# syntax=docker/dockerfile:1
# Un solo proceso: el binario inicializa directorios y abandona privilegios por sí
# mismo (ADR 0002). Las etapas de build corren en la arquitectura del equipo que
# construye ($BUILDPLATFORM) y compilan en cruzado hacia $TARGETARCH, sin emulación;
# la etapa final no ejecuta RUN. Versiones fijadas: ADR 0030, «Precisiones».

# 1. Frontend (independiente de la arquitectura destino)
FROM --platform=$BUILDPLATFORM node:22.23.5-alpine3.23 AS frontend
WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY frontend/ ./
RUN npm run build

# 2. Binario estático musl con el frontend embebido
FROM --platform=$BUILDPLATFORM rust:1.99.1-alpine3.22 AS backend
RUN apk add --no-cache musl-dev zig tzdata \
    && cargo install --locked cargo-zigbuild@0.24.1
WORKDIR /src
COPY rust-toolchain.toml ./
# El compilador y los targets musl son los de rust-toolchain.toml, como en la CI.
RUN rustup toolchain install
COPY Cargo.toml Cargo.lock ./
COPY backend/ backend/
COPY --from=frontend /src/frontend/dist frontend/dist
ARG TARGETARCH
# Trabajos de compilación en paralelo (vacío: los de cargo). En equipos con poca
# memoria: --build-arg BUILD_JOBS=2.
ARG BUILD_JOBS
# El registro de crates es común a las dos arquitecturas, que se construyen a la
# vez: `sharing=locked` evita que ambas descompriman el mismo crate en paralelo.
RUN --mount=type=cache,target=/usr/local/cargo/registry,sharing=locked \
    --mount=type=cache,target=/src/target,id=discodrilo-target-${TARGETARCH} \
    case "${TARGETARCH}" in \
      amd64) TARGET=x86_64-unknown-linux-musl ;; \
      arm64) TARGET=aarch64-unknown-linux-musl ;; \
      *) echo "Arquitectura no soportada: ${TARGETARCH}" >&2; exit 1 ;; \
    esac \
    && cargo zigbuild --release --locked ${BUILD_JOBS:+--jobs "${BUILD_JOBS}"} \
         --package discodrilo --target "${TARGET}" \
    && cp "target/${TARGET}/release/discodrilo" /discodrilo

# 3. Imagen final
FROM alpine:3.22
LABEL org.opencontainers.image.title="Discodrilo" \
      org.opencontainers.image.description="Gestor de archivos autoalojado para carpetas del host, con permisos y MCP." \
      org.opencontainers.image.source="https://github.com/EzequielPL/Discodrilo" \
      org.opencontainers.image.licenses="MIT"
# Datos de zona horaria (independientes de la arquitectura) para TZ, sin RUN emulado.
COPY --from=backend /usr/share/zoneinfo /usr/share/zoneinfo
# El hijo de extracción PDF (ADR 0029) es este mismo ejecutable (current_exe).
COPY --from=backend /discodrilo /usr/local/bin/discodrilo
# Valores de REQUIREMENTS §4. DISCODRILO_SHARES_DIR y DISCODRILO_DATA_DIR no se
# fijan: son solo de desarrollo (ADR 0017).
ENV PUID=1000 PGID=1000 UMASK=002 PORT=8080 TZ=UTC TRUSTED_PROXIES=""
# Solo /data: /shares no es un volumen; cada carpeta compartida la monta el usuario
# en /shares/<nombre> (un volumen anónimo ahí solo dejaría volúmenes huérfanos).
VOLUME ["/data"]
EXPOSE 8080
# docker stop: parada ordenada antes del SIGKILL (ADR 0030 §3).
STOPSIGNAL SIGTERM
ENTRYPOINT ["/usr/local/bin/discodrilo"]
