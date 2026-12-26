---
name: discodrilo-permisos
description: Reglas y pruebas del módulo de permisos de Discodrilo (roles admin/usuario, niveles ninguno/ver/editar por share, montajes ro, último admin). Úsala al añadir una operación que requiera autorización, al modificar backend/src/permissions o al gestionar usuarios y su matriz de permisos.
---

# Permisos

`backend/src/permissions/` es un módulo **independiente y puro**: recibe rol,
nivel del share y estado `ro`, y devuelve si una capacidad está permitida. No hace
E/S ni conoce HTTP ni MCP (RNF de extensibilidad: futuros accesos SMB/WebDAV lo
reutilizarán).

## Matriz

| Capacidad | ninguno | ver | editar | admin |
|---|---|---|---|---|
| Ver el share en listados | – | ✓ | ✓ | ✓ |
| Listar, info, buscar, descargar, previsualizar, leer (MCP) | – | ✓ | ✓ | ✓ |
| Crear, renombrar, mover, subir, escribir, borrar a papelera | – | – | ✓* | ✓* |
| Ver papelera y restaurar | – | – | ✓* | ✓* |
| Borrado definitivo / vaciar papelera | – | – | – | ✓* |
| Gestionar usuarios, permisos y carpetas compartidas | – | – | – | ✓ |

`*` Solo si el montaje es escribible. `ro` prevalece incluso para admin.

- Ausencia de fila en `permissions` = `ninguno`. Denegar por defecto.
- Share sin acceso: no aparece en los listados, y el acceso directo responde
  `FORBIDDEN` (403) (ADR 0014).
- Los permisos se consultan en cada operación (también al continuar y finalizar
  una subida tus); una sesión web o MCP abierta no conserva permisos revocados.
- Shares nuevos: `ninguno` para no-admins. Shares desaparecidos conservan sus filas.
- Share quitado por el admin: no existe para nadie, tampoco para él (`NOT_FOUND`), y
  conserva sus filas aunque se guarde la matriz (ADR 0034).
- Último admin: no se puede borrar ni degradar. Comprobación y escritura en la
  misma transacción de escritura (`BEGIN IMMEDIATE`).

## Al añadir una operación

1. Añade la variante a `Capability` (no booleanos sueltos).
2. Cúbrela en la prueba exhaustiva rol × nivel × ro del módulo.
3. Úsala desde el servicio de dominio, nunca desde el handler.
4. Si existe en REST y MCP, añade prueba de paridad.
5. Actualiza esta tabla y `docs/UI_SPECIFICATION.md` si cambia la UI.
