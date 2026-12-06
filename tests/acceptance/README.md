# Pruebas de aceptación

Procedimientos reproducibles para los criterios de `docs/REQUIREMENTS.md` §9 que no
cubren las pruebas automáticas. Un criterio solo se marca cumplido tras ejecutar su
procedimiento sobre la imagen publicada, anotando fecha, versión y resultado.

| # | Criterio (§9) | Procedimiento | Estado |
|---|---|---|---|
| 1 | Un `docker run` arranca y muestra la bienvenida | Comando de §4 con volúmenes vacíos; abrir `http://host:8080` | pendiente |
| 2 | `ver` no modifica nada por web ni MCP | Usuario `ver`; intentar cada mutación en la UI, en REST con `curl` y con cada herramienta MCP | pendiente |
| 3 | Sin acceso no lista ni descarga por ninguna ruta | Rutas manipuladas, ids de otro share, symlink externo dentro del share | pendiente |
| 4 | Subida de 20 GB se reanuda y no aparece hasta completar | Generar 20 GB, subir, cortar red y reiniciar contenedor a mitad, reanudar; comprobar que el nombre final no existe antes del fin y que el SHA-256 coincide | pendiente |
| 5 | Archivos subidos son de `PUID:PGID` y legibles por otros servicios | `stat` en el host; leer desde un contenedor Jellyfin/Plex con el mismo grupo | pendiente |
| 6 | Restaurable desde la papelera durante 30 días | Borrar, adelantar el reloj del contenedor 29 y 31 días, comprobar restauración y purga | pendiente |
| 7 | Cliente MCP con token opera con permisos de su usuario | Configurar Claude con el token; repetir el punto 2 con usuarios `ver` y `editar` | pendiente |
| 8 | Tag `v*` publica `amd64` y `arm64` en GHCR | Crear tag; `docker manifest inspect ghcr.io/<usuario>/discodrilo:<versión>` | pendiente |
