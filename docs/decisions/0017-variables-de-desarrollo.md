# 0017. Variables de entorno para desarrollo local

- Estado: aceptada
- Fecha: 2026-12-05
- Requisitos: §4

## Contexto
`/shares` y `/data` son fijos en la imagen, lo que impide `cargo run` fuera de Docker.

## Decisión
- `DISCODRILO_SHARES_DIR` (por defecto `/shares`) y `DISCODRILO_DATA_DIR` (por
  defecto `/data`).
- Son solo para desarrollo y pruebas: no aparecen en la tabla de variables del
  README de usuario ni se fijan en el Dockerfile.

- `DISCODRILO_RELEASES_URL` (desde la 1.1.1; por defecto, la API de GitHub): dónde se
  consulta la última versión, para que las pruebas no salgan a internet (ADR 0031).

## Consecuencias
La documentación de desarrollo local las explica (README, sección «Desarrollo local»).
