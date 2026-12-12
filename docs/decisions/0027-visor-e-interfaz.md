# 0027. Visor e interfaz completa

- Estado: aceptada
- Fecha: 2026-12-07
- Requisitos: RF-9, §6 (UI), §7, §9; precisa ADR 0004, 0006 y 0024

## Decisión
1. **Endpoint**: `GET /api/v1/shares/{id}/preview?path=` (también `HEAD`). Requiere
   `view` (el admin siempre); mismas reglas de ruta, ocultos y symlinks que la
   descarga (ADR 0024). Carpetas → 400. Tipo no admitido → 415
   `UNSUPPORTED_FILE_TYPE`. Texto de más de 1 MiB (1 048 576 bytes) → 413
   `PAYLOAD_TOO_LARGE`. Soporta `Range`, `ETag` e `If-Range` como la descarga.
2. **Tipos** (lista cerrada, por extensión sin distinguir mayúsculas; nunca se
   examina el contenido):
   - Imagen: jpg/jpeg, png, gif, webp, avif, bmp, ico, svg (`image/svg+xml`).
   - PDF: pdf (`application/pdf`).
   - Texto (`text/plain; charset=utf-8`, siempre, sea cual sea el original): txt,
     md, log, csv, tsv, json, xml, yaml/yml, toml, ini, conf, cfg, env, srt, vtt,
     nfo, sh, bash, ps1, bat, py, js, mjs, cjs, ts, tsx, jsx, css, scss, html, htm,
     rs, go, java, kt, c, h, cpp, hpp, cs, rb, php, sql, lua, swift, dockerfile,
     gitignore… (sin extensión → no admitido). HTML y XML también como
     `text/plain`: nunca se interpretan.
3. **Cabeceras** en toda respuesta 2xx/206: `X-Content-Type-Options: nosniff`,
   `Content-Security-Policy: default-src 'none'; img-src 'self' data:;
   style-src 'unsafe-inline'; sandbox`, `Content-Disposition: inline` (nombre en
   `filename*` UTF-8), `Cache-Control: private, no-cache`,
   `Cross-Origin-Resource-Policy: same-origin`, `Referrer-Policy: no-referrer`.
4. **SVG sin scripts**: la interfaz lo muestra con `<img>` y el servidor añade la
   CSP `sandbox`, por si se abre directamente.
5. **PDF**: `pdfjs-dist` (versión reciente, worker local, cargado bajo demanda),
   con `isEvalSupported: false`, `enableScripting: false` y sin formularios
   interactivos; se renderiza en `<canvas>` página a página.
6. **Texto**: la interfaz lo decodifica como UTF-8 sustituyendo bytes inválidos y lo
   muestra en `<pre>` sin resaltado; más de 1 MiB → aviso y descarga.
7. **Navegación**: el archivo abierto va en la URL (`?ver=<nombre>`); Atrás cierra el
   visor. Anterior/siguiente recorre los archivos (no carpetas) de la carpeta
   actual en el orden de la tabla; los no admitidos muestran «No se puede
   previsualizar» con descarga. Teclas ← → y Esc. Descarga siempre visible.
8. **Menú lateral**: lista las carpetas autorizadas. «Transferencias» no es una
   página: abre y despliega el panel de subidas.
9. **Tipografía**: Geist y Geist Mono servidas localmente (paquetes
   `@fontsource-variable`, licencia OFL).
10. **Accesibilidad**: contraste AA en ambos temas (ADR 0006), foco visible, foco
    atrapado en diálogos, `prefers-reduced-motion`. axe en las E2E sin
    infracciones `serious` ni `critical`.
11. **E2E**: Playwright en `tests/e2e`, solo Chromium (escritorio y móvil), contra
    el binario real con shares temporales; job aparte en `ci.yml`.

## Fuera de alcance
Vídeo, audio, miniaturas, Office, edición de texto y selector de tema.

## Consecuencias
- pdf.js añade ≈ 1,5 MB a la imagen, descargado solo al abrir un PDF.
- Los casos con symlinks y permisos reales de las E2E solo corren en CI (Linux).

## Precisiones tras la auditoría (2026-12-08)
12. **CSP de la SPA**: `index.html` y todos sus recursos (no `/api` ni `/mcp`)
    llevan `Content-Security-Policy: default-src 'self'; script-src 'self';
    worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:
    blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri
    'none'; frame-ancestors 'none'; form-action 'self'`. El `index.html` de Vite
    no tiene scripts en línea; pdf.js (chunk dinámico) y su worker (`worker-src`)
    son del mismo origen y las fuentes Geist, locales. `'unsafe-inline'` solo en
    estilos (atributos `style` de React). Las E2E, incluidos el PDF pintado y
    axe, pasan con ella sin violaciones. Además bloquea cualquier manejador en
    línea (p. ej. de un SVG insertado por error).
13. **pdf.js 6**: ya no existe `isEvalSupported` (no genera código con `eval` ni
    `new Function`) y `enableScripting` solo lo lee la capa de anotaciones HTML,
    que no se usa; el motor de scripts (`pdf.sandbox`) no se carga. Se pasan
    igualmente, con `enableXfa: false`, por si una versión futura las recupera.
14. **Anotaciones**: `AnnotationMode.ENABLE`: se pinta en el canvas la apariencia
    de las anotaciones (sellos, campos rellenos), sin capa HTML ni formularios
    interactivos.
15. **Límites del PDF**: zoom acotado a 25–400 %; el canvas no pasa de 2^24
    píxeles (ancho × alto × dpr², como `maxCanvasPixels` de pdf.js): por encima se
    reduce la resolución de render y se mantiene el tamaño en pantalla.
16. **Sin cmaps, fuentes estándar, wasm ni perfiles ICC de pdf.js**: servirlos
    amplía alcance y tamaño de la imagen. Algunos PDF (CJK con cmaps externos,
    imágenes JPEG 2000, perfiles ICC, fuentes estándar no incrustadas) pueden
    verse mal o fallar; el error ofrece la descarga.
17. **Cerrar sesión** responde con `Clear-Site-Data: "cache"` para que no queden
    previsualizaciones en la caché del navegador (solo la caché: la cookie ya se
    borra y el almacenamiento local guarda preferencias).
18. **Teclado**: ← → no cambian de archivo si el foco está en contenido que aún se
    puede desplazar en esa dirección (texto sin ajuste, PDF ampliado, que es
    enfocable); al llegar al borde, sí. Un avance que espera la página siguiente
    del listado se descarta si entretanto se cierra el visor o cambian la carpeta
    o el archivo.
19. **Backend del visor**:
    - El tipo se comprueba tras la autorización y las reglas de ruta de la
      descarga: un 415 nunca revela más que la descarga.
    - Una carpeta (también la raíz) → 400 `INVALID_INPUT`.
    - Sin 304: no se evalúa `If-None-Match` (`ETag` e `If-Range` como la descarga).
    - `.ico` → `image/x-icon`.
    - Un symlink interno se clasifica por la extensión del enlace, no del destino.
    - 413 (texto de más de 1 MiB) también con `Range` y con `HEAD`.
    - `Dockerfile` sin extensión no se admite (solo `*.dockerfile`).
    - `UNSUPPORTED_FILE_TYPE` pasa de 400 a 415.
    - `nosniff` va en el contenido y en los errores del propio visor; los
      rechazos previos (401, 409, consulta mal formada) son errores comunes JSON.

## Precisiones (2026-12-10)
Revisión de la interfaz del explorador (no cambia lo anterior; lo completa):
20. **Ancho**: el explorador usa `max-w-7xl` (fluido hasta 1280 px); el resto de
    páginas conserva `max-w-4xl`. Lo decide el layout según la ruta.
21. **Títulos**: `h1` del explorador = carpeta actual (en la raíz, el share), con
    «N elementos» (el `total` del listado) y las insignias de permiso. Cada
    pantalla da nombre a la pestaña: «<página> — Discodrilo»; el visor, «<archivo>
    — Discodrilo» mientras está abierto.
22. **Barra de acciones**: un único botón primario, «Subir», con Archivos, Carpeta y
    Nueva carpeta (solo con `editar` y sin `ro`); «Descargar carpeta» es secundario.
    Descargar, Renombrar (con un solo elemento), Mover y Eliminar solo aparecen con
    selección: en escritorio como barra contextual («N seleccionados», quitar
    selección) en la misma línea; en móvil, en la barra inferior de una fila (icono
    sobre etiqueta, áreas ≥ 44 px).
23. **Desplazamiento**: en escritorio la caja de la lista se ajusta al contenido y,
    si no cabe, ocupa el alto restante de la ventana con su propio scroll (sin
    scroll de página; cabecera de columnas fija). En móvil la lista se desplaza con
    la página (virtualizador de ventana). La virtualización se mantiene.
24. **Migas en móvil**: `share › … › padre › actual` en una línea, enlaces de 44 px;
    «…» despliega los niveles intermedios. En escritorio, completas con `title`.
25. **Teclado del listado** (patrón de explorador de archivos): flechas, Inicio/Fin y
    Re Pág/Av Pág mueven el foco y dejan seleccionada solo la fila destino; con
    Mayús extienden desde el ancla; con Ctrl/Cmd solo mueven el foco. Espacio
    alterna la fila enfocada; Intro abre; Ctrl+A, todo; Escape limpia; F2 y Supr
    actúan sobre la selección (o la fila enfocada). La casilla ocupa toda su celda.
26. **Foco al navegar**: al entrar en una carpeta, a su primera fila (o al aviso de
    carpeta vacía); al volver (Atrás o migas), a la fila de la carpeta de la que se
    viene. Tras crear o renombrar, el elemento se enfoca; en escritorio queda
    seleccionado y en móvil solo se resalta un momento (no entra en modo selección).
27. **Avisos**: en móvil salen arriba, bajo la cabecera, para no tapar la barra de
    selección, el botón flotante ni el panel de subidas; en escritorio, abajo a la
    derecha como antes.

## Precisiones (2026-12-11)
Login, bienvenida y estados vacíos y de error (no cambia lo anterior; lo completa):
28. **Login y bienvenida**: desde `lg` (1024 px), pantalla dividida: a la izquierda
    la marca arriba y el formulario centrado sin tarjeta (`max-w-sm`, título grande
    como único `h1`, texto corto, campos y botón a ancho completo de 44 px de alto);
    a la derecha (≈ 38 %), un panel `bg-selection` con una ilustración SVG en línea
    propia (ventana del explorador, carpetas y la mascota), pintada solo con tokens
    (`fill-*`/`stroke-*`), decorativa (`aria-hidden`) y sin recursos externos (CSP
    del punto 12). Por debajo de `lg`, solo marca y formulario. Títulos: login
    «Bienvenido a Discodrilo» (pestaña «Iniciar sesión»); bienvenida «Te damos la
    bienvenida» (pestaña «Bienvenida»). Mismos campos, validación, errores, bloqueo,
    redirección y CSRF que antes.
29. **Estados vacíos y de error**: componente común `EmptyState` (icono Lucide en un
    círculo `bg-selection`, título, texto y acciones, centrado y más compacto en
    móvil) y su variante `ErrorState` (`role="alert"`, borde continuo, círculo
    `bg-danger-soft`; el 404 usa el círculo neutro). Se usa en carpeta vacía (con `editar` y sin `ro`: «Arrastra
    archivos aquí o usa «Subir»», en móvil solo «Subir»; si no, texto neutro),
    búsqueda sin resultados (el aviso `status` se mantiene para lectores de
    pantalla), Inicio sin carpetas o sin montajes, papelera vacía o sin papeleras,
    404 de la aplicación y errores del explorador y de la papelera.
30. **Errores del explorador**: 404 → «Esta carpeta no existe» con «Ir a «share»»
    (principal) e «Ir a Inicio»; si falta la raíz, «Esta carpeta compartida no
    existe» y solo Inicio. Servidor inalcanzable, 503 y 5xx → «Reintentar»
    (principal) e «Ir a Inicio»; 403 → «Sin acceso» e Inicio. El mensaje del
    servidor se muestra salvo en el 404, donde repetía el título.
31. **Avisos en línea** (`Alert`): icono por tono (Info, TriangleAlert,
    CircleAlert, CircleCheck) y etiqueta solo para lectores de pantalla («Aviso:»,
    «Error:»…), como los toasts. El tono informativo pasa de `bg-surface` con borde
    `line` (no se distinguía) a `bg-selection` con borde `accent` al 60 %.

## Precisiones (2026-12-11, visor)
Revisión de la interfaz del visor (no cambia lo anterior; lo completa):
32. **Ajustar al ancho limitado**: el ancho de la página ajustada es el disponible
    menos 32 px de margen, sin pasar de **900 px CSS** (`MAX_FIT_WIDTH`). A 1440 px
    un A4 queda al ≈ 151 % (antes ≈ 237 %: solo se veía el tercio superior); en
    móvil sigue ajustando al ancho (390 px → 358 px, ≈ 60 %). La escala resultante
    se acota igual a 25–400 % y el canvas a 2^24 píxeles (§15). El modo inicial
    sigue siendo «Ajustar al ancho» (ya limitado): no se añade «ajustar a la
    página», que en PDF verticales dejaría la letra demasiado pequeña.
33. **Ir a página**: campo «Página [n] de N» (`<label>` visible desde `sm`, solo
    para lectores de pantalla en móvil; `inputmode="numeric"`; «de N» como
    descripción). Salta con Intro (el foco sigue en el campo) o al salir de él; un
    valor fuera de 1..N o no numérico vuelve en silencio a la página actual, sin
    error. ← → dentro del campo mueven el cursor y no cambian de archivo (§18: el
    visor ignora esas teclas en un `input`); Escape sigue cerrando el visor. El
    anuncio «Página n de N» queda en una región `aria-live` oculta.
34. **Flechas distintas y barra compacta**: las de página son ↑ ↓ (`ChevronUp`/
    `ChevronDown`, «Página anterior/siguiente»); las de archivo, en la cabecera,
    siguen siendo ← → (`ChevronLeft`/`ChevronRight`, como las teclas). La barra del
    PDF cabe en una fila a 390 px (separadores y huecos menores, zoom en `text-xs`);
    por debajo se parte antes que desbordar. Botones y campo de 44 px en móvil (40 y
    32 px de alto desde `sm`).
35. **PDF de una página**: sin flechas, campo ni anuncio de página; solo el zoom.
36. **Cabecera y texto**: el nombre ocupa hasta dos líneas en móvil (una desde
    `sm`), corta en cualquier punto si no hay espacios y lleva `title`. En «No
    encontrado» el botón Descargar no se muestra (deshabilitado seguía verde y
    parecía activo); mientras se busca el archivo sí, deshabilitado, para que la
    cabecera no salte. «Ajustar líneas» es un interruptor (`role="switch"`,
    `aria-checked`) con pista y botón: el estado se ve por la posición, no solo por
    el color (pista `control` 3,24/3,15 : 1 apagado; `on-accent` sobre `accent`
    encendido).

## Precisiones (2026-12-11, detalles)
Pulido de la interfaz (no cambia lo anterior; lo completa):
37. **Áreas táctiles**: `Button` (y `buttonClass`) mide 44 px de alto en móvil
    (`min-h-11`) y 40 px desde `sm` (`sm:min-h-10`), así que diálogos, cabecera y
    barras de escritorio no cambian. Igual los botones de icono: «Borrar búsqueda»
    (44 → 32 px), los del panel de subidas (44 → 36 px), la caja de búsqueda y la
    ordenación móvil (44 px) y las entradas del menú principal (44 px en la franja
    móvil, 40 px desde `md`). El botón del login conserva 44 px también en
    escritorio (§28).
38. **Insignia de permiso**: una sola insignia por share, en Inicio y en la cabecera
    del explorador. «Permiso: Ver» en tono neutro (texto `muted` sobre `surface`,
    icono de ojo); «Permiso: Editar» en acento (`accent` sobre `selection`, lápiz).
    Con montaje `ro` el texto añade «(montaje de solo lectura)» y lleva candado; con
    `editar` pasa además a tono de aviso (`warning` sobre `warning-soft`), porque el
    permiso no se puede ejercer. Sustituye a la insignia aparte «Solo lectura»; el
    aviso en línea del explorador (§29) se mantiene. El menú lateral no muestra el
    permiso (no cabe): sigue con su candado y «(solo lectura)» para lectores de
    pantalla. La API no cambia: `access` y `read_only` de `GET /shares` bastan.
39. **Búsqueda**: el campo indica dónde busca (placeholder «Buscar en <share>…»; la
    etiqueta accesible ya era «Buscar en <share>»). Cada resultado muestra debajo
    del nombre la carpeta que lo contiene, como la papelera («share/carpeta»; en
    la raíz, el share), precedida de «en» solo para lectores de pantalla; la ruta
    completa queda en `title`.
40. **Borrado múltiple**: el diálogo lista los nombres (como mucho 5, con `title` y
    truncados) y, si hay más, «y N elementos más» (`countText`). Si solo sobraría
    uno, se muestran los 6: «y 1 elemento más» ocuparía lo mismo. Con un solo
    elemento el nombre ya está en el título y no se lista.
41. **Renombrar**: el título es solo «Renombrar»; el nombre actual está en el campo
    (seleccionado sin la extensión), así que no se repite.
42. **Papelera en el menú**: solo aparece si el usuario puede usar alguna papelera,
    es decir, si tiene `editar` en algún share no `ro` (la misma regla que
    `Capability::Restore` del backend y que el selector de la página). Mientras
    cargan los shares no se muestra. La ruta `/papelera` sigue existiendo y su
    estado vacío «No hay papeleras disponibles» cubre el acceso directo.
43. **Franja móvil**: el menú principal desplazable lleva un degradado de 40 px
    (de `sidebar` a transparente) en el borde que aún tiene contenido: a la
    derecha al principio, a la izquierda al desplazarse, ninguno si cabe todo. Es
    decorativo (`aria-hidden`, sin eventos de puntero); su opacidad cambia en
    150 ms y sin transición con `prefers-reduced-motion`. Solo por debajo de `md`.

## Precisiones (2026-12-12, bloque 7)
Pulido de la interfaz del explorador (no cambia lo anterior; lo completa):
44. **Carpeta vacía como zona de soltar**: con `editar` y sin `ro`, en escritorio
    es un recuadro `border-2 border-dashed border-line` (radio `lg`) que ocupa el
    alto que queda bajo la cabecera hasta el pie de la ventana (flex en columna
    desde el layout: `main` y el contenedor del explorador son `flex-1`; mínimo
    288 px), sin scroll de página a 1280×720 ni a 1920×1080. Dentro, centrados:
    una ilustración propia (ventana con carpetas y flecha de subida, solo tokens,
    `aria-hidden`), el título «Esta carpeta está vacía» (recibe el foco al llegar,
    §26), «Suelta archivos aquí para **Subir ▾**» y, bajo «Otras formas de
    empezar», «Crear carpeta» (secundario, abre el diálogo de nueva carpeta).
    «Subir ▾» es un botón con aspecto de enlace (`accent`, subrayado; nombre
    accesible «Subir archivos o carpetas») que abre el mismo menú que «Subir» de
    la barra (`UploadMenu` con `variant="link"`; sin test ids propios). En móvil,
    lo mismo sin borde (no se arrastra) y con «Usa «Subir» para añadir archivos».
    Sin `editar`, el estado neutro de antes (§29). Sustituye a los textos de §29.
45. **Cabecera del explorador**: migas encima; debajo, en una línea, el `h1`
    (`text-2xl` en negrita), la insignia de permiso (§38) y «N elementos». Los
    botones `secondary` pasan a fondo suave `sidebar` con borde `line` y todos los
    botones a `font-semibold`, para el peso de la maqueta en ambos temas (`fg`
    sobre `sidebar`: ≥ 13 / ≥ 11 : 1).
46. **Buscador en la barra superior**: desde `sm`, el explorador lleva su buscador
    a un hueco de la barra superior (portal en un contenedor `flex-1` entre la
    marca y la cuenta) y ocupa el ancho disponible hasta `max-w-3xl` (más ancho
    sería incómodo de leer en 1920 px). En móvil sigue en la página, bajo el
    título. El nombre de usuario de la barra se muestra desde `lg`. Sin atajos de
    teclado nuevos (excluidos por el usuario).
47. **Overlay de arrastre con destino**: «Suelta para subir» y «a share › carpeta
    › …» (ruta legible). **Sin `editar` no se muestra** (§7 de los requisitos:
    «Overlay de arrastre: solo con permiso `editar`»); no se añade un overlay de
    aviso para quien no puede subir.
48. **Panel de subidas, estados diferenciados**: subiendo (barra `accent`, «X de Y
    · velocidad · quedan T»; el porcentaje lo da la barra), reintentando solo
    (tus ya reintenta con `RETRY_DELAYS`; el panel lo muestra: icono de reintento,
    texto y barra `warning`, «Sin conexión · reintentando… (intento N)» o «Fallo
    temporal del servidor · …»; se anota desde `onShouldRetry` sin cambiar la
    decisión ni las esperas y se borra con el siguiente progreso), fallido (icono y
    motivo `danger`, sin barra, botón «Reintentar» con texto en la fila) y
    completado (check y texto `accent`).
49. **Resaltado en la búsqueda**: la parte del nombre que coincide va en `<mark>`
    (`bg-accent/30`, texto `fg`; ≥ 9 / ≥ 6 : 1), todas las apariciones, con el
    mismo plegado que el backend (NFKD, sin marcas combinantes, minúsculas): no
    distingue mayúsculas ni acentos. Se construye con nodos de React, sin HTML.

## Precisiones (2026-12-12, Inicio y escala)
Aprobadas por el usuario tras comparar capturas (zoom 100 % frente a 125 %) y la
maqueta «C · Bienvenida + mosaico»:
50. **Escala de escritorio**: desde `lg` la interfaz entera crece como con el zoom
    del navegador, cambiando el `font-size` de `html`: **112,5 % de 1024 a
    1535 px y 125 % desde 1536 px**; móvil y tablet siguen en 100 % (16 px).
    Se probó 125 % desde `lg`: a 1280×720 la carpeta vacía (§44) desbordaba con
    scroll de página y la columna Nombre se truncaba; con 112,5 % cabe. Es un
    porcentaje (respeta el tamaño de letra elegido por el usuario) y las media
    queries de Tailwind, en rem, no cambian (se miden con la base del navegador).
    Para que todo escale, las medidas del sistema pasan a rem: `--spacing-sidebar`
    15rem, `--spacing-header` 4rem, `--spacing-row` 3rem y radios 0.5/0.625/
    0.75rem (a escala 1, los mismos 240/64/48 y 8/10/12 px). Lo que se mide en JS
    lee el tamaño real de 1rem (`lib/rootScale.ts`, `useRemPx`, que se actualiza
    al cruzar los cortes): el alto de fila del listado virtual (3rem; 3,75rem en
    móvil), su cabecera fija, el margen inferior (1,5rem) y el alto mínimo de la
    caja (18rem), de modo que la fila virtual mide lo mismo que su posición; y en
    el visor, el tope de «ajustar al ancho» (900 px a escala 1 = 56,25rem: 1012,5
    px a 112,5 %, 1125 px a 125 %) y su margen. El zoom del PDF sigue en px CSS
    (100 % = tamaño CSS de la página), como antes. Las áreas táctiles de 44 px
    solo importan en móvil, donde la escala no cambia. Bordes y contornos de foco
    siguen en px.
51. **Inicio, «Bienvenida + mosaico»**: usa el mismo ancho y alineación que el
    explorador (`max-w-7xl`, no la columna `max-w-4xl`). Arriba, una franja
    (`surface`, borde `line`, radio `lg`) con la ilustración de la carpeta vacía
    (§44, ahora `components/ui/FolderIllustration`, `aria-hidden`; oculta en
    móvil), el saludo «Hola, <usuario>» como `h1` (la pestaña sigue siendo
    «Inicio — Discodrilo») y un resumen en cifras grandes (`<dl>`): carpetas
    compartidas (singular/plural), «con permiso de editar» y «libres para subir».
    Ambas cifras de escritura cuentan solo los shares donde se puede escribir:
    `editar` y montaje no `ro` (editar sobre `ro` no permite escribir nada, §38).
    El espacio libre **no se suma** (varios shares suelen compartir disco y la API
    no dice cuáles): si todos los shares donde se puede escribir muestran el mismo
    espacio (mismo texto formateado: un solo share o el mismo disco) se da esa
    cifra; si difieren, la mayor como «Hasta X». Sin shares escribibles o sin
    dato, no se muestra. Debajo, un mosaico (`grid` `auto-fill`, mínimo 15rem;
    una columna en móvil) de tarjetas enlazadas al share: cuadrado de icono
    (carpeta Lucide; `accent` sobre `selection` si se puede escribir, `muted` sobre
    `sidebar` si solo ver o `ro`, con candado si `ro`), nombre (`h2`), insignia de
    permiso (§38, sin estirarse) y «X libres». Los estados de carga, error y vacío
    no cambian; la franja muestra el saludo sin cifras mientras tanto. No se
    añaden datos al backend.
