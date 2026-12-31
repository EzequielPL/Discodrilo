# 0024. Listado, búsqueda, descarga y ZIP

- Estado: aceptada
- Fecha: 2026-12-06
- Requisitos: RF-4, RF-6, RF-10, §6; precisa ADR 0007, 0019, 0020 y 0021

## Decisión
1. **Listado paginado**: el servidor lee y ordena la carpeta completa y devuelve
   páginas de 500 entradas (`limit` máximo 1000) con un cursor opaco que codifica
   la última entrada devuelta. La web carga más al desplazarse con una lista
   virtualizada. MCP usa la misma paginación.
2. **Symlinks**: un symlink interno funciona como su destino en el listado y la
   descarga directa. Búsqueda y ZIP incluyen los symlinks internos a archivos y no
   recorren los symlinks a carpetas. Los externos, rotos o que apuntan a algo oculto
   se listan deshabilitados y nunca se siguen.
3. **Fallos en el ZIP**: lo que desaparece entre el paso 1 y el 2 se omite; un error
   de lectura a mitad de un archivo corta la descarga para que el navegador la marque
   como fallida. Nombre: `<carpeta>.zip` si se descarga una sola carpeta;
   `<share>.zip` para una selección.
4. **Ocultos por ruta directa**: 404 `NOT_FOUND`, no 403.
5. **`Range`**: un solo rango por petición; con varios se responde 200 completo.
6. **Búsqueda**: consulta de 1 a 255 caracteres, como máximo 4 búsquedas a la vez
   en el servidor; se detiene si el cliente cancela.
7. **Dependencias**: `cap-std` y `zip` (ADR 0020, 0021), `unicode-normalization`
   para ignorar acentos; en el frontend `@tanstack/react-table`,
   `@tanstack/react-virtual` y `lucide-react`.

## Precisiones tras la auditoría (2026-12-06)
8. **Carreras de symlinks**: tras resolver la ruta real, se abre componente a
   componente sin seguir symlinks (`cap-fs-ext`, del mismo proyecto que `cap-std`),
   y los metadatos de una descarga salen del descriptor abierto.
9. **ETag fuerte** (tamaño y fecha en nanosegundos); `If-Range` exige coincidencia
   exacta con el ETag o con `Last-Modified`.
10. **Búsquedas en cola**: la quinta espera turno y la espera cuenta para los 10 s.
11. **ZIP**: `\` se sustituye por `_` en los nombres de las entradas (evita que un
    descompresor de Windows salga de la carpeta); como máximo 8 ZIP escribiéndose a
    la vez (los demás esperan) y 60 s de espera máxima por bloque enviado; como
    máximo 20 ZIP pendientes por sesión y 1000 en total (409); `HEAD` sobre un ZIP
    responde 405 sin consumirlo.
12. **Selección explícita**: un symlink interno a una carpeta seleccionado
    directamente sí se recorre (el usuario lo ve como carpeta); los que cuelgan
    dentro de la selección no. Lo que el servidor no puede leer se omite del ZIP.
13. **Enlaces deshabilitados por ruta directa**: externo o en bucle → 403; roto o
    hacia algo oculto → 404.

## Precisión sobre enlaces borrados durante su uso (2026-12-24)
14. **Los enlaces se siguen uno a uno** (precisa el punto 8): `ShareRoot::resolve` lee
    el destino de cada symlink y avanza carpeta a carpeta sin seguir ninguno, en vez
    de usar `Dir::canonicalize`. Si un enlace se borra mientras Linux lo sigue, en
    ext4 `openat2` puede abrir la carpeta que lo contiene: se listaba esa carpeta y,
    al borrar o crear a través del enlace, se actuaba sobre el elemento del mismo
    nombre en ella (reproducido con una prueba; siempre dentro del share). Máximo 40
    enlaces por ruta, como Linux; los errores no cambian (punto 13).

## Precisión sobre el orden de la búsqueda (2026-12-29)
15. **Por niveles y desde la carpeta abierta** (precisa el punto 6): el recorrido bajaba
    hasta el fondo de cada carpeta antes de mirar la siguiente. Con muchos archivos, los
    10 s se iban en una sola y no aparecía algo que estaba a dos niveles.
    - Mira primero lo menos profundo. Empieza por la carpeta indicada en `from` (la que se
      ve en el explorador) y sigue con el resto del share, sin repetirla: cambia el orden,
      no el alcance de RF-10. Los resultados salen en ese orden.
    - Si `from` ya no existe, está oculta o no es una carpeta, empieza por la raíz. Una
      ruta mal formada es 400. MCP no tiene `from`.
    - Solo se piden tamaño y fecha de lo que coincide. Si el disco no dice el tipo al
      listar, se consulta aparte.
    - El plazo y la cancelación se miran también antes de abrir cada carpeta. El ZIP
      conserva su recorrido.
    - Sigue sin haber índice: en un share muy grande, lo más profundo puede quedar sin
      mirar, y la interfaz lo dice (ADR 0027 §155).

## Precisión sobre el orden por nombre (2026-12-30)
16. **Los números, por su valor** (precisa el punto 1): «1, 2, 10» en vez de «1, 10, 2»,
    como en el explorador de Windows. Vale para el listado (también el desempate de los
    demás órdenes), los discos y carpetas compartidas (ADR 0027 §68), el selector de
    carpetas de Ajustes y MCP.
    - Sigue sin distinguir mayúsculas ni acentos. A igualdad («1» y «01») deciden el
      texto y el nombre exacto, así que dos nombres distintos nunca empatan.
    - Sin separadores ni decimales: «1.10» va detrás de «1.9», como en las versiones.
    - El cursor no cambia de formato.

## Consecuencias
- Un share conocido pero no montado responde 503 `SHARE_UNAVAILABLE`.
- Las pruebas de symlinks y de la carrera de sustitución corren solo en Linux.
- El listado no tiene límite de tiempo; en montajes de red muy lentos puede tardar.
