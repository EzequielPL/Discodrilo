---
name: discodrilo-herramienta-mcp
description: Reglas para implementar o cambiar las herramientas del servidor MCP de Discodrilo (/mcp, Streamable HTTP, rmcp, tokens Bearer). Úsala al tocar backend/src/mcp, docs/api/mcp.md o la autenticación por token personal.
---

# Servidor MCP

Contrato: `docs/api/mcp.md`. Requisito: RF-11.

## Reglas

- Exactamente estas herramientas: `list_shares`, `list_dir`, `search`, `get_info`,
  `read_file`, `create_folder`, `rename`, `move`, `delete`, `write_file`.
  Ninguna otra sin aprobación. Nunca herramientas de administración, purga,
  gestión de tokens ni acceso arbitrario al host.
- Endpoint `/mcp`, mismo binario y puerto, transporte Streamable HTTP con `rmcp`.
- `Authorization: Bearer <token>` en **cada** petición: buscar por hash, rechazar
  revocados y actualizar `last_used_at`.
- Cada herramienta llama al **mismo servicio de dominio** que REST, con el
  `Principal` del dueño del token. Sin lógica de permisos propia.
- Errores de herramienta: `isError: true` con el mismo `ErrorCode` que REST.
- `read_file`: 1 MB tanto de entrada como de texto producido (también PDF); PDF
  sin texto o cifrado → error concreto, sin OCR; binario → `UNSUPPORTED_FILE_TYPE`.
  La extracción PDF corre siempre en el subproceso `__extract-pdf` con límites
  (ADR 0029); nunca dentro del proceso del servidor.
- `write_file`: 10 MB decodificados, `encoding: utf8 | base64`, `overwrite` false
  por defecto, staging y `rename` atómico.
- `delete` siempre envía a la papelera.

## Pruebas (`backend/tests/mcp.rs`)

Token ausente, inválido y revocado; usuario `ver` intentando cada herramienta de
escritura; share sin acceso; montaje `ro`; límites de tamaño; paridad de resultado
con REST para la misma operación; permiso revocado con sesión MCP abierta.
