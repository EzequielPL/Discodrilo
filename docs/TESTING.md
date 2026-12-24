# Estrategia de pruebas

| Nivel | Dónde | Herramienta | Qué cubre |
|---|---|---|---|
| Unitarias backend | `backend/src/**` (`#[cfg(test)]`) | `cargo test` | Permisos (rol × nivel × ro), validación de rutas, configuración, errores |
| Integración backend | `backend/tests/` | `cargo test` | API, tus, papelera, recuperación, MCP y paridad REST/MCP |
| Unitarias frontend | `frontend/src/**/*.test.tsx` | Vitest + Testing Library | Componentes, estados, validación, visibilidad por permiso |
| End-to-end | `tests/e2e/` | Playwright | Flujos completos contra el binario real |
| Script de actualización | `tests/update/run.sh` | sh, Docker, Compose y systemd (solo CI) | Actualización, vuelta atrás y botón contra la imagen construida (ADR 0031) |
| Aceptación | `tests/acceptance/` | Manual reproducible | Criterios de §9 que requieren Docker, 20 GB, reloj o GHCR |

Pruebas transversales obligatorias: matriz de permisos aplicada a REST y MCP;
montaje `ro` incluido el admin y el mantenimiento; rutas manipuladas, codificaciones,
symlinks y sustituciones concurrentes; sesiones vencidas y cambio de contraseña;
reinicios en puntos críticos de subida, borrado y restauración; memoria con archivos
grandes; búsqueda con mayúsculas, acentos, límite y timeout.

Las pruebas que dependen de Linux se marcan con `#[cfg(target_os = "linux")]` y
corren en CI. Al terminar un cambio, la skill `discodrilo-verificar` indica qué
ejecutar y cómo informar de lo no ejecutado.
