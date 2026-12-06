# 0009. Límites de las herramientas MCP

- Estado: aceptada
- Fecha: 2026-12-05
- Requisitos: RF-11

## Decisión
- `read_file`: 1 MB aplicado tanto al archivo de entrada como al texto producido,
  también para PDF. PDF cifrado o sin texto → error concreto; sin OCR.
- `write_file`: `encoding: utf8 | base64` (por defecto UTF-8); 10 MB sobre los bytes
  decodificados; `overwrite` falso por defecto; staging y `rename` atómico.

## Consecuencias
La biblioteca de PDF debe permitir procesamiento acotado en tiempo y memoria (fase 0).
