# 0025. Gestión de archivos y papelera

- Estado: aceptada
- Fecha: 2026-12-07
- Requisitos: RF-7, RF-8, §6; precisa ADR 0007, 0008 y 0011

## Decisión
1. **Nombres nuevos** (crear, renombrar): no vacíos ni solo espacios; sin `/`, `\`
   ni NUL; sin `.` inicial; como máximo 255 bytes. No se recortan ni se alteran.
2. **Sin sobrescritura**: en Linux, `renameat2(RENAME_NOREPLACE)` (crate `rustix`);
   donde no se admite, comprobación justo antes del `rename`.
3. **Conflictos**: renombrar o mover sobre algo existente → 409; cambiar solo
   mayúsculas se permite; mover una carpeta dentro de sí misma → 400. Mover
   devuelve resultado por elemento (ADR 0011). Para guardar los dos, ver el punto 19.
4. **Restaurar con conflicto**: el sufijo va antes de la extensión
   (`foto (restaurado).jpg`, `Fotos (restaurado)`); si también existe,
   `foto (restaurado 2).jpg`, etc. Los padres que faltan se recrean; si uno es un
   archivo, se falla (ADR 0008).
5. **Borrado definitivo directo**: el admin puede eliminar definitivamente sin pasar
   por la papelera. Desde el 2026-12-28 la interfaz no lo ofrece fuera de la Papelera
   (ADR 0027 §113); el endpoint sigue.
6. **Vaciar y purgar** se ejecutan en el momento; si el servidor se corta, la
   conciliación al arrancar las completa.
7. **Huérfanos**: lo que hay en `.discodrilo/trash` sin registro en la base de datos
   no se borra nunca automáticamente; solo se registra en el log.
8. **Navegación**: entrada «Papelera» (`/papelera`) con selector de los shares
   donde el usuario tiene `editar`.

## Precisiones tras la auditoría (2026-12-07)
9. La papelera guarda la **ruta real** (sin symlinks): lo borrado a través de un
   symlink interno se restaura en la carpeta real.
10. Cambiar solo mayúsculas se permite únicamente si el destino es el mismo
    elemento (mismo dispositivo e inodo), también en montajes que no distinguen
    mayúsculas; si es otro elemento, 409.
11. Las carpetas llevan el sufijo de restauración al final (`Fotos 2024.06
    (restaurado)`). Si ningún nombre libre cabe en 255 bytes, 409 y el elemento
    sigue en la papelera.
12. Si hay anotaciones pendientes y no existe la papelera en disco (probable disco
    sin montar), la conciliación no cierra nada y lo registra en el log.
13. El borrado definitivo directo no se anota: si el servidor se corta a mitad, la
    carpeta queda borrada en parte y hay que repetirlo.

## Consecuencias
- Borrar a la papelera es un `rename` dentro del share: un elemento en otro punto de
  montaje dentro del share no se puede enviar a la papelera
  (`CROSS_DEVICE_OPERATION`).
- Cada operación anota su estado en `trash_entries` antes de tocar el disco
  (`deleting`, `restoring`, `purging`); el arranque reconcilia.
- Pruebas de fallos inyectados en cada estado intermedio.

## Precisiones (2026-12-11)
Interfaz de la papelera (no cambia el comportamiento):
14. Aviso informativo arriba: lo eliminado se puede restaurar durante 30 días en su
    ubicación original y después se elimina automáticamente (RF-8).
15. Cada elemento: nombre, «Ubicación original: <share>/<carpeta>» (en la raíz, solo
    el share; sin repetir el nombre; solo se parten las palabras que no caben),
    autor, fecha y días restantes. «Restaurar» es la acción visible; el borrado
    definitivo (solo admin) es un botón de icono con nombre accesible y `title`
    «Eliminar definitivamente «nombre»», con el mismo diálogo de confirmación. En
    móvil ambas van en una fila bajo el texto, con áreas de 44 px. «Vaciar
    papelera» es la única acción `danger` visible.
16. Avisos: «Se restauró «nombre» en «<share>/<carpeta>»»; si el servidor renombró,
    también el nombre final («… como «foto (restaurado).jpg» …»). Plurales con
    «elemento/elementos» («Se eliminó 1 elemento», «2 elementos no se pudieron
    eliminar»).
17. Vocabulario único con el explorador: «Eliminar», «Eliminar definitivamente» y
    «Vaciar papelera» («Eliminado por», «Se elimina en N días»); no «Borrar».
18. **Todas las papeleras juntas** (corrige el punto 8: ya no hay selector):
    `GET /trash` devuelve en una sola lista las entradas de todos los shares montados
    en los que el usuario tiene `editar` y son escribibles, con el mismo orden y
    cursor que la de un share, y cuántas hay en cada uno. Los demás shares se omiten
    sin error. Cada entrada lleva su `share_id`; restaurar y borrar siguen siendo por
    share. `DELETE /trash` vacía de una vez las de todos los shares montados y
    escribibles, solo admin (los demás reciben `FORBIDDEN`), y suma los purgados y los
    fallidos: un fallo no detiene el resto. Sin tablas ni migraciones nuevas.

## Precisiones (2026-12-28)
19. **Mover guardando los dos**: `on_conflict: "rename"` en la petición mueve con el primer
    nombre libre (`acta (1).txt`), como al subir; en una carpeta el número va al final
    (`Fotos 2024.06 (1)`). Sin pedirlo sigue siendo 409. No existe la opción de reemplazar.
    Si ningún nombre libre cabe en 255 bytes, 409 y no se mueve. MCP `move` no cambia:
    siempre 409.
