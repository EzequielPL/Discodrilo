---
name: discodrilo-rutas-seguras
description: Checklist de seguridad de rutas y filesystem para Discodrilo (path traversal, symlinks, archivos ocultos, .discodrilo, montajes ro, rename atómico, PUID/PGID/UMASK). Úsala siempre que un cambio lea, escriba, liste, mueva, borre o resuelva rutas dentro de /shares, o al revisar código de backend/src/filesystem.
---

# Rutas y filesystem seguros

Todo acceso a `/shares` pasa por `backend/src/filesystem/`. Ningún otro módulo
abre, lista ni renombra rutas directamente.

## Entrada

- La ruta llega **relativa al share**, separada por `/`; la raíz es `""`.
- Rechaza: rutas absolutas, `..`, componentes vacíos o `.`, bytes NUL y cualquier
  componente que empiece por `.` (incluido `.discodrilo`). El separador es solo `/`;
  `\` es un carácter válido de un nombre existente (ADR 0016).
- Valida nombres nuevos (crear, renombrar, subir): no vacíos, sin `/` ni `\`,
  sin `.` inicial.
- En subidas, excluye `.DS_Store`, `Thumbs.db`, `desktop.ini` y `._*` (RF-5).

## Resolución

- No basta `canonicalize()` más comprobar prefijo (carrera TOCTOU). Toda operación
  se hace relativa al `cap_std::fs::Dir` del share, solo dentro de
  `backend/src/filesystem`; nunca con `std::fs` y rutas absolutas (ADR 0020).
- Symlink que apunta fuera del share: se lista **deshabilitado**, sin revelar el
  destino, y no se puede leer ni descargar a través de él.
- Las mutaciones sobre un symlink actúan sobre el enlace, no sobre su destino.
- Detecta bucles de symlinks en búsqueda y ZIP.
- No dejes que el sistema siga un symlink (`canonicalize`, abrir una ruta con varios
  componentes): si lo borran a la vez, Linux puede abrir la carpeta que lo contiene.
  Usa `ShareRoot::resolve` y `open_dir_nofollow` (ADR 0024 §14).

## Escritura

- Comprueba el permiso del usuario **y** el estado real del montaje. `ro`
  prevalece sobre todo, también para admin y para las tareas de mantenimiento.
- Traduce `EROFS` → `SHARE_READ_ONLY`, `EACCES` → `FORBIDDEN`,
  `ENOSPC` → `INSUFFICIENT_STORAGE`, `EXDEV` → `CROSS_DEVICE_OPERATION`
  (nunca sustituirlo por copiar y borrar).
- Publicación atómica: escribe en `<share>/.discodrilo/uploads` y `rename` al
  destino; el nombre final nunca aparece con contenido parcial.
- Archivos y carpetas creados con `PUID`/`PGID`/`UMASK`.
- Revalida existencia y conflictos justo antes de publicar; nunca sobrescribas
  implícitamente.

## Salida

- Nunca devuelvas rutas absolutas del host, ni en respuestas ni en errores.
- Oculta entradas que empiezan por `.`.

## Pruebas mínimas (unitarias en `backend/src/filesystem/*`, `backend/tests/browse.rs` y `backend/tests/downloads.rs`)

`../`, `%2e%2e/`, ruta absoluta, NUL, archivo existente con `\` en el nombre
(se lista, descarga, renombra y borra), `\` en un nombre nuevo (se rechaza),
componente oculto, `.discodrilo`,
symlink externo (archivo y directorio), symlink interno válido, symlink roto,
bucle de symlinks, sustitución de un directorio por symlink entre resolución y uso,
montaje `ro` con admin y nombre reservado en subida.
