# 0008. Reemplazo y restauración

- Estado: aceptada
- Fecha: 2026-12-05
- Requisitos: RF-5, RF-8, RF-11

## Decisión
- «Reemplazar» es atómico (staging y `rename`), sin versionado y sin enviar el
  anterior a la papelera. El diálogo de conflicto lo advierte.
- Al restaurar, si la carpeta original ya no existe se recrean sus padres cuando es
  seguro y escribible; si un archivo ocupa un padre, se falla explícitamente.
- Si el destino existe, se restaura como `nombre (restaurado)`.

## Precisión (2026-12-28)
El diálogo compara tamaño y fecha de los dos archivos, propone primero «Guardar los dos» y
dice en «Reemplazar el que está» que se pierde para siempre (ADR 0027 §116).

## Consecuencias
Pruebas de restauración con padres ausentes y ocupados en la fase 3.
