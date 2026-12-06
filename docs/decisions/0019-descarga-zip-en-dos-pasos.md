# 0019. Descarga ZIP en dos pasos

- Estado: aceptada
- Fecha: 2026-12-05
- Requisitos: RF-6, §6 (archivos grandes, CSRF)

## Contexto
Con `POST` + `fetch` el navegador acumula el ZIP en memoria; con un formulario HTML
no se puede enviar la cabecera CSRF.

## Decisión
1. `POST /shares/{id}/archive` con `{paths}` (protegido por CSRF) valida permisos y
   rutas y devuelve `{archive_id, expires_at}`.
2. `GET /shares/{id}/archive/{archive_id}` transmite el ZIP; el navegador lo descarga
   de forma nativa. El id es aleatorio, de un solo uso, ligado a la sesión que lo
   creó y caduca a los 5 minutos. Se guarda en memoria.
3. Los permisos se revalidan al empezar la descarga.

## Consecuencias
Pruebas: id reutilizado, caducado o de otra sesión → 404; permiso revocado entre
ambos pasos → 403.
