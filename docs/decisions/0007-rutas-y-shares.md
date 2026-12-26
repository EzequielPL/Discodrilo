# 0007. Rutas, shares y ocultos

- Estado: aceptada; un share puede ser también una carpeta de un montaje (ADR 0034)
- Fecha: 2026-12-05
- Requisitos: RF-3, RF-4, RF-7, §6 (seguridad)

## Decisión
- Un share se identifica por su nombre bajo `/shares`. Reutilizar el nombre recupera
  sus permisos anteriores (se documenta en el README).
- Los elementos ocultos no se listan **ni son accesibles por ruta directa**, incluido
  `.discodrilo`, por REST y por MCP.
- Resolución confinada con descriptores (implementada con `cap-std`, ADR 0020); los symlinks externos
  se muestran deshabilitados sin revelar su destino; las mutaciones actúan sobre el
  enlace.
- Un `rename` que cruza dispositivos devuelve `CROSS_DEVICE_OPERATION`; no se
  sustituye por copiar y borrar.

## Consecuencias
Pruebas de traversal y symlinks específicas de Linux en CI.
