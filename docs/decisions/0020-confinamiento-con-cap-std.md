# 0020. Confinamiento de rutas con `cap-std`

- Estado: aceptada
- Fecha: 2026-12-06
- Requisitos: RF-4, RF-5, §6 (rutas seguras, symlinks)

## Contexto
Comprobar rutas como texto no detecta symlinks ni carreras (comprobar y luego abrir).
`openat2` con `RESOLVE_BENEATH` no existe en kernels < 5.6, frecuentes en NAS.
Pruebas en `docs/spikes/fase0.md` §1.

## Decisión
1. Cada share se abre una vez como `cap_std::fs::Dir` (4.x). Toda operación sobre su
   contenido (leer, listar, crear, renombrar, mover, borrar, papelera, staging de
   subidas) se hace relativa a ese `Dir`. La ruta del usuario nunca se convierte en
   una ruta absoluta del host.
2. `backend/src/filesystem` es el único módulo que toca el contenido de `/shares`.
   El resto del backend no usa `std::fs` sobre los shares.
3. Un escape detectado por `cap-std` se traduce a un error de dominio sin rutas.
4. Los symlinks se inspeccionan con `symlink_metadata`/`read_link` y los externos se
   listan como deshabilitados sin seguirlos (ADR 0007).
5. No se usa `openat2` directamente.

## Consecuencias
Pruebas en la fase 2: `..`, rutas absolutas, symlinks relativos y absolutos hacia
fuera, mutaciones a través de symlinks y carrera de sustitución, en `amd64` y
`arm64`. Una revisión de código rechaza cualquier acceso a `/shares` fuera de
`filesystem`.
