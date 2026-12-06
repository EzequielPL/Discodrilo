---
name: discodrilo-verificar
description: Ejecuta las comprobaciones de calidad de Discodrilo (formato, clippy, tests Rust, lint, typecheck, tests y build del frontend, build Docker) y reporta los resultados, incluidas las comprobaciones que no se pudieron ejecutar. Úsala al terminar cualquier cambio de código y antes de dar una tarea por completada.
---

# Verificación

Ejecuta desde la raíz del repositorio lo que aplique al cambio. Son los mismos
pasos que `.github/workflows/ci.yml`.

## Backend

```bash
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
```

## Frontend

```bash
cd frontend
npm ci            # solo si cambió package-lock.json o no hay node_modules
npm run lint
npm run typecheck
npm test
npm run build
```

## Contrato (cambios en docs/api/openapi.yaml)

```bash
npx --yes @redocly/cli@1.34.5 lint --config docs/api/redocly.yaml docs/api/openapi.yaml
```

## Imagen (cambios en Dockerfile, dependencias o empaquetado)

```bash
docker build -t discodrilo:dev .
```

## Informe obligatorio

Al terminar, informa en tres listas:

1. **Ejecutado y pasó** — comando y resultado.
2. **Ejecutado y falló** — comando y salida relevante. No ocultes fallos.
3. **No ejecutado** — comando y motivo (herramienta ausente, requiere Linux,
   requiere Docker, prueba manual de aceptación como la de 20 GB…).

No declares cumplido un criterio de `REQUIREMENTS.md` §9 solo porque pasen pruebas
pequeñas; los procedimientos de aceptación están en `tests/acceptance/`.
