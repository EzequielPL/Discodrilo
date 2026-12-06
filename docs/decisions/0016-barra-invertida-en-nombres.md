# 0016. Barra invertida en nombres

- Estado: aceptada
- Fecha: 2026-12-05
- Requisitos: RF-4, RF-7

## Contexto
En Linux `\` es un carácter válido en un nombre de archivo, y Plex/Jellyfin u otros
servicios pueden crear archivos así.

## Decisión
- En las rutas de la API el único separador es `/`; `\` es un carácter más.
- Los archivos existentes con `\` se listan, descargan, previsualizan, renombran,
  mueven y borran con normalidad.
- Los nombres **nuevos** (crear, renombrar, subir, `write_file`) no pueden contener
  `\`, por compatibilidad con clientes Windows.

## Consecuencias
Pruebas de ambos casos en `backend/tests/filesystem.rs`.
