# 0033. Elementos del sistema de Windows en la raíz de un share

- Estado: aceptada
- Fecha: 2026-12-25
- Requisitos: RF-4; precisa ADR 0007 y 0020

## Contexto
Al compartir un disco entero de Windows aparecen en su raíz la papelera de Windows, los
puntos de restauración y los archivos de memoria. No sirven de nada en Discodrilo, y borrar
o mover alguno puede estropear algo.

## Decisión
1. **Se tratan como los ocultos**: no se listan, buscan ni entran en un ZIP, y por ruta
   directa no existen (404). Vale igual para la web y el MCP. En el disco no se toca nada.
2. **Solo en la raíz del share**, sin distinguir mayúsculas. En una subcarpeta son nombres
   normales. Tampoco cuentan como shares si alguien monta el disco directamente en
   `/shares`.
3. **Lista cerrada de nombres inequívocos** (`SYSTEM_ROOT_NAMES` en `filesystem/path.rs`).
   No están «Recovery», «Windows» ni «Program Files»: pueden ser carpetas de una persona,
   y ocultarlas parecería una pérdida de datos.
4. **Se decide con la carpeta real**, después de resolver los symlinks: un enlace hacia
   `$RECYCLE.BIN` o hacia la raíz no lo salta.
5. **Crear, renombrar, mover, subir o restaurar con uno de esos nombres en la raíz se
   rechaza** antes de escribir, con un mensaje que dice por qué. Si se permitiera, el
   elemento desaparecería de la vista nada más crearlo.

## Consecuencias
- No es un control de acceso: quien no debe ver un disco no debe tener permiso en él. Los
  nombres cortos de Windows (`SYSTEM~1`) no se reconocen.
- Algo borrado con una versión anterior que tenga uno de esos nombres sigue en la papelera,
  pero no se puede restaurar.
