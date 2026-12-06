---
name: discodrilo-migracion-sqlite
description: Cómo crear y probar migraciones SQLite de Discodrilo con sqlx. Úsala al añadir o cambiar tablas, columnas, índices o restricciones en backend/migrations, o al escribir consultas que dependan del esquema.
---

# Migraciones SQLite

- Ubicación: `backend/migrations/NNNN_descripcion.sql`, numeración consecutiva de
  4 dígitos. **Nunca edites una migración ya publicada**; crea una nueva.
- SQLite guarda metadatos de la aplicación (usuarios, shares, permisos, sesiones,
  tokens, subidas, papelera). **Nunca** contenido ni catálogo de archivos.
- Conexión: `foreign_keys=ON`, `journal_mode=WAL`, `busy_timeout` acotado y pool
  pequeño. Tiempos en UTC como texto RFC 3339, igual que en `0001_initial.sql`.
- Secretos: solo hashes (argon2id para contraseñas; hash para sesiones y tokens).
- Rutas: siempre relativas al share, con `CHECK` cuando sea posible.
- Estados como `TEXT` con `CHECK (state IN (...))`.
- Toda tabla nueva necesita un requisito que la justifique (skill
  `discodrilo-alcance`). No crear tablas de grupos, compartición, favoritos,
  versiones ni catálogo de archivos.

## Pruebas

- Test de integración que aplica todas las migraciones sobre una base vacía.
- Test de cada restricción nueva (CHECK, UNIQUE, FK, cascada).
- Si la migración transforma datos, test con datos de la versión anterior.
