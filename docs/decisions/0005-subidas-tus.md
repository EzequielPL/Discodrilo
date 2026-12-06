# 0005. Subidas tus

- Estado: aceptada
- Fecha: 2026-12-05
- Requisitos: RF-5, §9

## Decisión
- tus 1.0 núcleo + `creation` + `termination` en `/api/v1/uploads`.
- Trozo inicial de **8 MiB**, ajustable tras medir; cada `PATCH` se procesa en streaming.
- `POST /shares/{id}/upload-plan` detecta conflictos antes de transferir.
- La publicación revalida permisos y conflictos; si aparece un conflicto nuevo se
  conserva el staging y se pide decisión sin retransmitir.
- El offset confirmado representa datos persistidos; al arrancar se reconcilia con
  el tamaño real del staging.
- Limpieza a las 24 h desde la última actividad válida.

## Consecuencias
Reanudar tras cerrar el navegador puede requerir volver a elegir el archivo. Prueba
de aceptación de 20 GB en `tests/acceptance/`.
