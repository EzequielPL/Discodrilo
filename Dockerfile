# syntax=docker/dockerfile:1
# Un solo proceso: el binario inicializa directorios y abandona privilegios por sí
# mismo (ADR 0002). Las etapas de build corren en la arquitectura del equipo que
# construye ($BUILDPLATFORM) y compilan en cruzado hacia $TARGETARCH, sin emulación.
# Pendiente de la fase 7: medir el tamaño (< 30 MB) y validar PUID/PGID.

# 1. Frontend (independiente de la arquitectura destino)
FROM --platform=$BUILDPLATFORM node:22-alpine AS frontend
WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# 2. Binario estático musl con el frontend embebido
FROM --platform=$BUILDPLATFORM rust:1-alpine AS backend
RUN apk add --no-cache musl-dev zig tzdata \
    && cargo install --locked cargo-zigbuild
WORKDIR /src
COPY rust-toolchain.toml ./
# Instala la versión y los targets musl declarados en rust-toolchain.toml.
RUN rustup toolchain install
# Con Cargo.lock presente se compila con --locked.
COPY Cargo.toml Cargo.lock* ./
COPY backend/ backend/
COPY --from=frontend /src/frontend/dist frontend/dist
ARG TARGETARCH
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/src/target,id=discodrilo-target-${TARGETARCH} \
    case "${TARGETARCH}" in \
      amd64) TARGET=x86_64-unknown-linux-musl ;; \
      arm64) TARGET=aarch64-unknown-linux-musl ;; \
      *) echo "Arquitectura no soportada: ${TARGETARCH}" >&2; exit 1 ;; \
    esac \
    && LOCKED=$([ -f Cargo.lock ] && echo --locked || true) \
    && cargo zigbuild --release ${LOCKED} --package discodrilo --target "${TARGET}" \
    && cp "target/${TARGET}/release/discodrilo" /discodrilo

# 3. Imagen final
FROM alpine:3.22
# Datos de zona horaria (independientes de la arquitectura) para TZ, sin RUN emulado.
COPY --from=backend /usr/share/zoneinfo /usr/share/zoneinfo
COPY --from=backend /discodrilo /usr/local/bin/discodrilo
ENV PUID=1000 PGID=1000 UMASK=002 PORT=8080 TZ=UTC
VOLUME ["/data"]
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/discodrilo"]
