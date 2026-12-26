# 0032. Se retira la actualización desde la web

- Estado: aceptada
- Fecha: 2026-12-25
- Requisitos: RF-12; deja sin efecto ADR 0031 §6–11

## Contexto
La 1.1.1 podía actualizarse con un botón si en el host había un script instalado. Exigía
Linux, root y un temporizador para ahorrar unas pocas órdenes, y en Windows no servía. Se
pide quitarlo y dejar el aviso y una guía clara.

## Decisión
1. **Se eliminan** el script, sus pruebas, `POST /admin/updates/install` y las señales de
   `/data/update`. El aviso (ADR 0031 §1–5) no cambia. El campo `installer` se queda fijo en
   `none` hasta la 1.2.0: una página de la 1.1.1 abierta durante la actualización lo lee, y
   sin él se rompería justo antes de recargarse. (Retirado en la 1.2.0.)
2. **La guía empieza por la copia de `/data`**: sin el script nadie la hace, y una versión
   anterior no arranca con la base de datos ya migrada.
3. **Órdenes iguales en cualquier terminal** (bash, PowerShell, cmd): una por línea, sin
   `&&` ni variables. La copia usa `docker cp`, que vale para volúmenes y para carpetas del
   host y no necesita otra imagen.
4. **Con `docker run` se renombra el contenedor anterior**, no se borra: conserva la
   configuración para consultarla y no se pierde de vista un `/data` en un volumen anónimo.
   Discodrilo no conoce la orden con la que se creó, así que no la muestra.

## Alternativas descartadas
- **Contenedor auxiliar con el socket de Docker**: control total del host y un servicio
  más, que §3 excluye.
- **Mantener el script sin el botón**: habría que seguir manteniéndolo y probándolo para
  Linux, y la guía necesita igualmente los pasos a mano.

## Consecuencias
- La «Cómo actualizar» de la 1.1.1 descarga el script de la etiqueta de la versión nueva,
  donde ya no está (404). El README y las notas de la 1.1.2 lo avisan.
- Un script ya instalado sigue en el host hasta ejecutar `--uninstall`: sin señales no hace
  nada. Discodrilo no borra `/data/update`, que puede contener la última copia de la base
  de datos.
