# Pantallas y comportamiento
Fuente normativa: sección 7 de REQUIREMENTS.md. Navegación: Inicio, discos y carpetas compartidas autorizados, Transferencias, Papelera, Usuarios, Notificaciones y Ajustes (los tres, admin), Mi cuenta. Sin favoritos, recientes, grupos ni lockers. Buscar en el share actual o, fuera del explorador, en todos los accesibles o en el elegido.

| Pantalla | Diseño y estados |
|---|---|
| Bienvenida | Crear primer admin; validación; desaparece tras setup |
| Elige tus carpetas | Tras crear el admin (`/bienvenida/carpetas`, solo admin): el selector de «Añadir carpeta»; al añadir una se puede seguir con otra; «Ahora no» o, si ya hay alguna, «Continuar» llevan a Inicio (ADR 0027 §99) |
| Login | Usuario/contraseña, error, bloqueo y retorno a ruta original |
| Inicio | «Discos»: permiso, ro, barra de uso, libre y total, «Casi lleno» con menos del 10 %; «Carpetas»: permiso, ro, en qué disco está y, si no se ve lo que la contiene, espacio libre; vacío sin acceso o, para el admin, sin carpetas añadidas, con «Añadir carpeta»; debajo, el admin ve cuántos discos y carpetas montadas hay sin añadir (ADR 0027 §100) |
| Explorador | Breadcrumbs, carpetas en cuadrícula sobre los archivos o todo en lista (control «Vista», ADR 0027 §103), tabla nombre/tipo/tamaño/fecha, ordenación, selección (casillas solo en los archivos), acciones según permiso (barra contextual y, en escritorio, menú contextual sobre la fila, la cabecera de columnas y cualquier carpeta: ADR 0027 §80 y §94), vacío/carga/error |
| Móvil | Lista compacta, con las carpetas en dos columnas o en lista, menú por elemento, pulsación larga, subida flotante solo con editar |
| Subida | Archivos/carpeta, drag overlay solo editar, panel persistente con velocidad/ETA/pausa/reintento/error/ocultar/cerrar/aviso salida, que flota sin mover el contenido (ADR 0027 §91); oculto, un cocodrilo animado con el progreso (§95) |
| Transferencias | Subidas en curso con sus acciones; historial propio (completada, cancelada, sin terminar) con carpeta, tamaño y fecha, cargar más y borrar; vacío/carga/error (ADR 0027 §91) |
| Conflicto | Reemplazar, renombrar, omitir, aplicar a todos; fusionar carpetas |
| Gestión | Crear/renombrar con validación; una carpeta que también se comparte por separado no se renombra, mueve ni borra desde el disco (ADR 0034 §12); mover dentro del share con selector y destinos inválidos deshabilitados |
| Borrado | Confirmación papelera; definitivo solo admin |
| Visor | PDF, texto <=1 MB, imagen, anterior/siguiente, zoom de PDF e imagen (botones, porcentaje, Ctrl + rueda, pellizco, doble clic), descarga alternativa |
| Búsqueda | Lupa o Ctrl+F: barra flotante con búsquedas recientes (solo en el navegador) y, fuera del explorador, en todas las carpetas (agrupado, 8 por carpeta y «Ver los N») o en la elegida (ADR 0027 §93); nombre sin acentos/caso, rutas, carga/vacío/fallo de una carpeta/límite 200 y 10s por carpeta |
| Papelera | Todas las carpetas o una (filtro en fila); ruta original, autor, días restantes, restaurar; vaciar todas o la elegida, solo admin |
| Usuarios | Lista, rol, crear/editar/borrar/reset; último admin protegido |
| Usuario | Matriz por share Ninguno/Ver/Editar, primero los discos, con el aviso de que un disco incluye sus carpetas; oculta para admin (ADR 0027 §102) |
| Mi cuenta | Cambiar contraseña, crear/copiar una vez/revocar tokens MCP, último uso |
| Notificaciones | Solo admin: en el menú lateral con contador (en móvil, en la cabecera); panel con la versión nueva, «Cómo actualizar» y «Ver novedades»; vacío/desactivadas/carga/error (ADR 0027 §96) |
| Ajustes › Carpetas | Solo admin: carpetas compartidas con su disco y ruta, «Solo lectura» y, si falta, «No montada» o «No encontrada» con «Reintentar»; «Añadir carpeta» y «Quitar» con confirmación; vacío/carga/error (ADR 0027 §99, ADR 0034) |
| Ajustes › Discos | Solo admin: libre, total y usado de cada disco, con barra; «Solo lectura», «Sin añadir», «Espacio desconocido»; «Añadir un disco»; vacío/carga/error (ADR 0027 §99 y §102) |
| Ajustes › Actualizaciones | Solo admin: versión instalada, última y última comprobación, «Buscar ahora» e interruptor de avisos; carga/error (ADR 0027 §96) |
| Añadir carpeta | Solo admin: discos y, dentro, sus carpetas, con migas; se añade la carpeta abierta y el botón la nombra; lo ya añadido lo dice y se puede abrir; sin permiso de lectura, no; vacío/carga/error/más de 1000 (ADR 0027 §99 y §102) |
| Añadir un disco | Solo admin: ruta en el servidor, nombre y «Solo lectura»; la línea para `docker run` o Compose con «Copiar» y los pasos siguientes; nada se envía (ADR 0027 §102) |
| Cómo actualizar | Solo admin: diálogo con los pasos y sus órdenes para copiar (copia de `/data`, Compose o `docker run`) (ADR 0027 §98, ADR 0032) |
| Error | 404, servidor inalcanzable, toasts de éxito/error/información con barra de tiempo |

Permisos: ninguno no ve share; ver permite listar, buscar, descargar, previsualizar; editar añade modificaciones y restauración; admin añade gestión, elección de carpetas y purga definitiva. Montaje ro prevalece. UI no sustituye autorización backend. Todas las pantallas y estados de esta tabla están implementados (ADR 0027); el estilo visual está en `DESIGN_SYSTEM.md` y las capturas en `screenshots/`.
