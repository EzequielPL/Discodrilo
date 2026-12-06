# 0001. sqlx con SQLite

- Estado: aceptada
- Fecha: 2026-12-05
- Requisitos: §3, §10

## Contexto
§10 deja abierta la elección entre `sqlx` y `rusqlite`.

## Decisión
`sqlx` con SQLite, migraciones embebidas desde `backend/migrations`, `foreign_keys=ON`,
WAL, `busy_timeout` acotado y pool pequeño. Tiempos en UTC como texto RFC 3339.
SQLite solo guarda metadatos; nunca contenido ni catálogo de archivos.

## Consecuencias
Consultas asíncronas sin `spawn_blocking` propio para la base. Ninguna transacción
puede permanecer abierta durante una transferencia. Esquema en `0001_initial.sql`.
