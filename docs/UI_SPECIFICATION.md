# Pantallas y comportamiento
Fuente normativa: sección 7 de REQUIREMENTS.md. Navegación: Inicio, carpetas montadas autorizadas, Transferencias, Papelera, Usuarios, Notificaciones y Ajustes (los tres, admin), Mi cuenta. Sin favoritos, recientes, grupos ni lockers. Buscar en el share actual o, fuera del explorador, en todos los accesibles o en el elegido.

| Pantalla | Diseño y estados |
|---|---|
| Bienvenida | Crear primer admin; validación; desaparece tras setup |
| Login | Usuario/contraseña, error, bloqueo y retorno a ruta original |
| Inicio | Tarjetas de shares, permiso, ro, espacio libre real; vacío sin acceso o sin montajes |
| Explorador | Breadcrumbs, tabla nombre/tipo/tamaño/fecha, ordenación, selección, acciones según permiso (barra contextual y, en escritorio, menú contextual sobre la fila, la cabecera de columnas y cualquier carpeta: ADR 0027 §80 y §94), vacío/carga/error |
| Móvil | Lista compacta, menú por elemento, pulsación larga, subida flotante solo con editar |
| Subida | Archivos/carpeta, drag overlay solo editar, panel persistente con velocidad/ETA/pausa/reintento/error/ocultar/cerrar/aviso salida, que flota sin mover el contenido (ADR 0027 §91); oculto, un cocodrilo animado con el progreso (§95) |
| Transferencias | Subidas en curso con sus acciones; historial propio (completada, cancelada, sin terminar) con carpeta, tamaño y fecha, cargar más y borrar; vacío/carga/error (ADR 0027 §91) |
| Conflicto | Reemplazar, renombrar, omitir, aplicar a todos; fusionar carpetas |
| Gestión | Crear/renombrar con validación; mover dentro del share con selector y destinos inválidos deshabilitados |
| Borrado | Confirmación papelera; definitivo solo admin |
| Visor | PDF, texto <=1 MB, imagen, anterior/siguiente, zoom de PDF e imagen (botones, porcentaje, Ctrl + rueda, pellizco, doble clic), descarga alternativa |
| Búsqueda | Lupa o Ctrl+F: barra flotante con búsquedas recientes (solo en el navegador) y, fuera del explorador, en todas las carpetas (agrupado, 8 por carpeta y «Ver los N») o en la elegida (ADR 0027 §93); nombre sin acentos/caso, rutas, carga/vacío/fallo de una carpeta/límite 200 y 10s por carpeta |
| Papelera | Todas las carpetas o una (filtro en fila); ruta original, autor, días restantes, restaurar; vaciar todas o la elegida, solo admin |
| Usuarios | Lista, rol, crear/editar/borrar/reset; último admin protegido |
| Usuario | Matriz por share Ninguno/Ver/Editar; oculta para admin |
| Mi cuenta | Cambiar contraseña, crear/copiar una vez/revocar tokens MCP, último uso |
| Notificaciones | Solo admin: en el menú lateral con contador (en móvil, en la cabecera); panel con la versión nueva, «Actualizar» o «Cómo actualizar» y «Ver novedades»; vacío/desactivadas/carga/error (ADR 0027 §96) |
| Ajustes | Solo admin: versión instalada, última y última comprobación, «Buscar ahora», interruptor de avisos y si se puede actualizar desde Discodrilo; carga/error (ADR 0027 §96) |
| Actualizar | Órdenes para copiar (script y Compose); con el script instalado, confirmación, espera con el servidor cerrado, recarga sola y resultado (ADR 0031) |
| Error | 404, servidor inalcanzable, toasts de éxito/error/información con barra de tiempo |

Permisos: ninguno no ve share; ver permite listar, buscar, descargar, previsualizar; editar añade modificaciones y restauración; admin añade gestión y purga definitiva. Montaje ro prevalece. UI no sustituye autorización backend. Todas las pantallas y estados de esta tabla están implementados (ADR 0027); el estilo visual está en `DESIGN_SYSTEM.md` y las capturas en `screenshots/`.
