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
5. **PDF** (páginas continuas desde §63): `pdfjs-dist` (versión reciente, worker local, cargado bajo demanda),
   con `isEvalSupported: false`, `enableScripting: false` y sin formularios
   interactivos; se renderiza en `<canvas>` página a página.
6. **Texto** (codificaciones, §156): la interfaz lo decodifica como UTF-8 sustituyendo bytes inválidos y lo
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
    actúan sobre la selección (o la fila enfocada). Con el foco en una casilla, donde
    queda al marcarla, F2, Supr, Escape y Ctrl+A valen igual, solo sobre lo
    seleccionado. La casilla ocupa toda su celda (las carpetas ya no la tienen: §103).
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
33. **Ir a página** (con páginas continuas, ver §63): campo «Página [n] de N» (`<label>` visible desde `sm`, solo
    para lectores de pantalla en móvil; `inputmode="numeric"`; «de N» como
    descripción). Salta con Intro (el foco sigue en el campo) o al salir de él; un
    valor fuera de 1..N o no numérico vuelve en silencio a la página actual, sin
    error. ← → dentro del campo mueven el cursor y no cambian de archivo (§18: el
    visor ignora esas teclas en un `input`); Escape sigue cerrando el visor. El
    anuncio «Página n de N» queda en una región `aria-live` oculta.
34. **Flechas distintas y barra compacta** (ver §63): las de página son ↑ ↓ (`ChevronUp`/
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
40. **Borrado múltiple** (sustituido por §113): el diálogo lista los nombres (como mucho 5, con `title` y
    truncados) y, si hay más, «y N elementos más» (`countText`). Si solo sobraría
    uno, se muestran los 6: «y 1 elemento más» ocuparía lo mismo. Con un solo
    elemento el nombre ya está en el título y no se lista.
41. **Renombrar**: el título es solo «Renombrar»; el nombre actual está en el campo
    (seleccionado sin la extensión), así que no se repite.
42. **Papelera en el menú** («Mi cuenta» está en el menú del usuario desde §115; «Transferencias», según §149): solo aparece si el usuario puede usar alguna papelera,
    es decir, si tiene `editar` en algún share no `ro` (la misma regla que
    `Capability::Restore` del backend y que el selector de la página). Mientras
    cargan los shares no se muestra. La ruta `/papelera` sigue existiendo y su
    estado vacío «No hay papeleras disponibles» cubre el acceso directo.
43. **Franja móvil** (sustituida por §64 y §114): el menú principal desplazable lleva un degradado de 40 px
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

## Precisiones (2026-12-13, bloque 8)
Ayuda para añadir carpetas, soltar sin permiso y repaso visual (no cambia lo
anterior; lo completa; solo frontend):
52. **Cómo se añaden carpetas** (corregido por §99) (RF-3, §4 de los requisitos): las carpetas son
    subdirectorios montados en `/shares` y se detectan al arrancar, así que la
    interfaz no las crea; lo explica. Inicio sin carpetas, admin: «Para añadir
    carpetas, móntalas en `/shares` y recrea el contenedor. Por ejemplo:» con
    `-v /media/fotos:/shares/fotos` en un bloque de código (rutas de ejemplo
    genéricas, nunca rutas reales del host) y «Cada carpeta nueva empieza sin
    acceso para los demás usuarios: dáselo desde «Usuarios»». Sin enlace a la
    documentación: el repositorio de GitHub no es público y no hay otra URL
    fiable. Inicio sin carpetas, usuario: «Todavía no tienes acceso a ninguna
    carpeta» / «Pide al administrador que te dé acceso.». Inicio con carpetas,
    solo admin: bajo el mosaico, una línea `text-sm text-muted` (no un aviso)
    «¿Más carpetas? Móntalas en `/shares` y recrea el contenedor.». (Hasta el
    2026-12-24 decía «reinicia», que no basta: Docker fija los montajes al crearlo.)
53. **Aviso de carpetas sin acceso en «Usuarios»** (la tabla usa las mismas consultas, §117): `Alert` informativo «Nadie más
    tiene acceso a: fotos, películas. Asigna permisos desde cada usuario.» con
    los shares presentes (`available`) que ningún usuario no admin tiene en
    `ver` o `editar`. `GET /admin/users` solo da contadores por usuario (que
    además cuentan shares ausentes), así que se pide `GET /admin/users/{id}` de
    cada usuario no admin con algún permiso (los que no tienen ninguno no
    aportan nada); son consultas baratas, pocas en un servidor doméstico, y
    quedan en la caché que usa la ficha del usuario. Sin usuarios no admin no se
    pide nada ni se avisa; mientras falte un dato o si alguno falla, tampoco (no
    se avisa a medias). El backend no cambia.
54. **Soltar archivos donde no se puede subir**: `blockStrayFileDrops`
    (`features/transfers/fileDrop.ts`), instalado una vez en `App`, escucha
    `dragover` y `drop` en `window`: si el arrastre trae archivos (`Files`) y nadie
    lo ha aceptado antes (`defaultPrevented`, que pone el overlay de §47 en
    `document`), cancela el comportamiento por defecto con `dropEffect = "none"`.
    Así el navegador no abre el archivo (sacando al usuario de la app) sin
    permiso, con montaje `ro` ni fuera del explorador, el cursor indica que no se
    puede soltar y el `drop` ni siquiera llega. No muestra nada ni sube nada (§7:
    overlay solo con `editar`); texto y enlaces arrastrados no se tocan. La E2E
    usa arrastres reales de Chromium (`Input.dispatchDragEvent`): en un
    `DataTransfer` sintético `dropEffect` no se puede escribir.
55. **Repaso visual** (390×844, 1280×720 y 1920×1080, claro y oscuro): sin scroll
    horizontal en ninguna pantalla. Se corrigen tres defectos: en móvil, con solo
    «share › actual», la miga del share se recortaba al 24 % («Document…») y pasa
    a un tope del 60 % (con «…» intermedio sigue el 24 %); en la barra de
    selección móvil «Renombrar» se cortaba («Renombr…») y se reducen sus rellenos
    (`px-0.5`, `gap-0.5`, `ml-1`); en «Usuarios», la región `aria-live` vacía
    sumaba un `gap-6` de más bajo el título y queda fuera del flujo mientras está
    vacía (`empty:absolute`, no `hidden`, para seguir anunciando).

## Precisiones (2026-12-13, bloque 9)
Repaso visual de disposición (no cambia lo anterior salvo donde se indica; solo
frontend, sin cambios de API):
56. **Bienvenida y login sin scroll en portátiles**: con la escala de 112,5 %
    (§50) la bienvenida medía 819 px de alto y a 1280×720 dejaba «Crear
    administrador» fuera de la pantalla. Desde `lg` se reducen los márgenes
    verticales (columna `py-6` en vez de `py-8`; formulario `py-4` en vez de
    `py-12`, ya centrado en el alto) y el bloque del formulario pasa de
    `max-w-sm` a `max-w-md`, así que «Te damos la bienvenida» cabe en una línea y
    el texto en dos; los campos empiezan `mt-6`. Cabe sin scroll a 1280×720,
    1366×768 y 1920×1080 (también el login, que ya cabía); móvil y tableta no
    cambian. Con errores de validación puede aparecer scroll, como antes.
57. **«Usuarios» en móvil** («Borrar» está en «⋯» desde §117): por debajo de `sm` (el mismo corte compacto del
    explorador, `useCompactLayout`) la tabla se sustituye por una lista
    (`<ul aria-label="Usuarios">`) de filas apiladas: nombre (enlace a la ficha,
    con «(tú)»), «Rol · resumen de permisos» en `text-sm muted` y «Borrar»
    (`danger`, 44 px) siempre visible a la derecha. Desde `sm`, la tabla de
    siempre. Se renderiza una sola de las dos (no ambas ocultando una con CSS),
    para no duplicar nombres accesibles. Sin scroll horizontal a 390 px.
58. **Panel de subidas en escritorio**: pasa de abajo a la izquierda (tapaba el
    menú lateral) a **abajo a la derecha** (`right-4 bottom-4`, 26rem de ancho,
    alto máximo 45dvh en vez de 60dvh para que quede sitio para la lista a
    1280×720), dentro del área de contenido: no se cruza con el menú lateral
    desde `md` (a 768 px empieza en x = 336 px; el menú acaba en 240). En móvil
    sigue siendo la hoja inferior a ancho completo. El panel mide lo que ocupa
    abajo (`features/transfers/panelSpace.ts`: de su borde superior al pie de
    la ventana, con `ResizeObserver`; 0 sin panel) y lo publica como
    `useUploadPanelSpace()` y como `--upload-panel-space` en `html`. Con eso se
    reserva el hueco: en la lista del explorador de escritorio, `paddingEnd` del
    virtualizador (lo que tapa el panel más 0,5rem, menos el margen inferior de
    la caja) solo si las filas llegarían bajo el panel, de modo que al final de
    la lista la última fila queda encima y se puede pulsar (abierto o
    minimizado) sin scroll de página; en las demás páginas, `padding-bottom` de
    `main` (al menos el `p-6` de siempre); en el explorador móvil, el
    espaciador final mide lo mismo (antes, `h-14` fijo, que solo cubría el
    panel minimizado). Los avisos de escritorio (abajo a la derecha, §27) suben
    por encima del panel (`bottom: calc(var(--upload-panel-space) + 1rem)`).
59. **Mismo contenedor en todas las páginas**: Papelera, Mi cuenta, Usuarios, la
    ficha de usuario y el 404 usan el contenedor del explorador y el Inicio
    (`max-w-7xl`, `mx-auto`, mismo relleno), en lugar de la columna `max-w-4xl`
    centrada (sustituye la segunda mitad del §20), para que el contenido no
    salte al cambiar de página; a 1280 y 1920 px el título de cada página
    empieza en el mismo x. Solo el explorador y el Inicio ocupan además el alto
    restante (flex). Los formularios conservan un ancho de lectura dentro de su
    tarjeta, alineados a la izquierda: contraseñas `max-w-sm` (como antes), datos
    del usuario y alta de usuario `max-w-2xl`, matriz de permisos `max-w-3xl`.
60. **Inicio sin carpetas**: no se muestra la franja de bienvenida (§51), que
    quedaba casi vacía (sin cifras) y con una flecha de subir para quien no
    puede subir nada. Queda «Hola, <usuario>» como `h1` de página (`text-2xl`
    en negrita, como el resto de títulos) y debajo el estado vacío del bloque 8
    (§52, admin o usuario), cuyo icono Lucide en círculo (`HardDrive` o
    `FolderLock`) ya es la ilustración neutra. Con carpetas, la franja sigue
    igual, pero la ilustración (`FolderIllustration`, nueva prop `upload`) solo
    lleva la flecha de subir si hay algún share donde se puede escribir
    (`editar` y no `ro`, la misma regla de las cifras); si no, la ventana con
    carpetas sin flecha. Mientras carga, la franja sin cifras ni flecha.
61. **Aviso del último administrador** (texto cambiado en §148): «No se puede degradar al último
    administrador.» (pista del campo «Rol» de la ficha) solo aparece si el
    usuario de la ficha es admin y es el único admin, según `GET /admin/users`
    (la misma consulta y caché de «Usuarios»; solo se pide si el usuario es
    admin). En usuarios normales, o mientras no se sabe, no se muestra. El
    servidor sigue rechazando con 409 la degradación (RF-3).
62. **«Nueva carpeta» como botón de la barra** (corregido por §110 en ventanas estrechas; sustituye, en escritorio, a
    «Nueva carpeta» dentro de «Subir» del §22 y del §44): desde `sm` (el mismo
    corte que el resto de la barra de escritorio; a 768 px con menú lateral
    caben «Subir», «Nueva carpeta» y «Descargar carpeta» en una línea) es un
    botón `secondary` con `FolderPlus`, entre «Subir» y «Descargar carpeta»,
    solo con `editar` en un share que no es `ro`. El menú «Subir» queda con
    Archivos y Carpeta (también el «Subir ▾» de la carpeta vacía, que solo
    existe en escritorio y ya ofrece «Crear carpeta»). «Subir» sigue siendo el
    único botón primario. Con selección, «Nueva carpeta» se oculta (no actúa
    sobre la selección) y «Descargar carpeta» se queda, como antes: si se
    quedaran las dos, la barra contextual dejaría de caber en la misma línea a
    1440 px (§22; se comprobó: saltaba a una segunda línea). A anchos menores
    saltaba igualmente, hasta el §81. En móvil (compacto) no cambia: «Nueva carpeta» sigue dentro
    del botón flotante «Subir».

## Precisiones (2026-12-14, bloque 10)
Visor PDF continuo y menú móvil de iconos (aprobadas por el usuario; solo
frontend, sin cambios de API; sustituyen lo que se indica):
63. **PDF en páginas continuas** (sustituye en §5 «página a página», en §33 que el
    campo cambie la página mostrada, en §34 que ↑ ↓ cambien de página y en §35
    el canvas único; §32, §15 y §18 siguen igual): todas las páginas una debajo
    de otra (hueco `gap-3`, márgenes `p-4`), centradas, en un único contenedor
    desplazable del visor (`region` «Páginas del PDF», enfocable; el diálogo no
    se desplaza, sin doble scroll; en móvil, una columna a ancho completo con
    scroll táctil nativo). Una sola escala para todo el documento: «Ajustar al
    ancho» (§32, con la escala de escritorio §50) se calcula con el ancho de la
    página 1; el zoom (25–400 %) y su barra no cambian.
    - **Alto reservado**: cada página es un hueco `role="img"` «Página n de N»
      del tamaño que tendrá (redondeado como el canvas). Hasta conocer el suyo se
      usa el de la página 1; los tamaños reales se piden a pdf.js
      (`getPage().getViewport`) en segundo plano, por tandas de 25 (como el visor
      de pdf.js), y antes para las que se van a pintar. Al corregirse un alto, o
      al cambiar zoom o ancho, se conserva el punto de lectura (página y fracción
      en el borde superior), sin saltos.
    - **Solo se pintan las visibles ± 1**: la página visible (cálculo con las
      posiciones reservadas en cada desplazamiento, como mucho una vez por
      fotograma; no hace falta `IntersectionObserver`) y una más por cada lado
      tienen `<canvas>`; las demás, ninguno. La que sale cancela su render,
      vacía el canvas (ancho y alto 0, para que el navegador suelte la memoria),
      lo retira del DOM y pide a pdf.js que libere la página (`cleanup`). Un PDF
      de 300 páginas tiene 300 huecos y 2–4 canvas. El límite de 2^24 px por
      canvas (§15) se mantiene. Mientras se pinta, el hueco muestra «Cargando
      página n…» (`muted` sobre `surface`, `aria-busy`); pintada, fondo blanco y
      sombra. Un error de carga o de render muestra el error de siempre con
      Descargar.
    - **Campo «Página [n] de N»** (mismo campo y validación de §33): indica la
      página que ocupa más alto de la ventana (empate: la de arriba) y, al final
      del documento, la última; se actualiza al desplazarse. Escribir un número
      (Intro o salir del campo) desplaza hasta esa página, arriba con el hueco
      entre páginas encima (la 1, desde el principio), también si es la actual
      (vuelve a su principio). Tras un salto, el campo mantiene la página pedida
      mientras no se desplace (al final del documento no se puede subir más). Las
      flechas ↑ ↓ de la barra (§34) siguen: saltan a la anterior/siguiente. La
      región `aria-live` anuncia solo los saltos pedidos (campo y flechas), no
      cada página al desplazarse. Con N = 1, sin flechas, campo ni anuncio (§35).
    - **Teclado**: ↑ ↓, Av Pág, Re Pág, Inicio y Fin no se interceptan: con el
      foco en las páginas (Tab o clic) desplazan el contenedor de forma nativa.
      ← → siguen cambiando de archivo (salvo dentro del campo o mientras quede
      desplazamiento horizontal con zoom, §18) y Escape cierra.
64. **Menú principal en móvil con iconos** (sustituido por §114; sustituye §43 y, en móvil, la lista de
    carpetas del §8; en escritorio el menú lateral no cambia): por debajo de `md`
    (48rem, `useMobileNavigation`; se renderiza una sola de las dos variantes) la
    franja es una fila sin desplazamiento ni degradado, repartida con
    `justify-around`, que solo lleva las secciones como iconos Lucide: Inicio
    (`House`), Transferencias (`ArrowUpDown`, botón que abre el panel; el
    contador de subidas activas va sobre la esquina del icono, con «N activa(s)»
    para lectores de pantalla), Papelera (`Trash2`, con la regla de §42),
    Usuarios (`Users`, solo admin) y Mi cuenta (`UserRound`), en el orden del
    escritorio. Cada uno mide al menos 44 × 44 px y su nombre va en texto
    `sr-only`; el activo (`aria-current`) es una píldora `selection` con texto
    `accent` (4.97 / 7.55) y muestra su nombre al lado del icono. Cabe en una
    fila a 360 px con los cinco (admin) y el texto más largo activo. Las
    carpetas no están en la franja: el mosaico del Inicio (§51) las lista.
    Dentro de una carpeta, Inicio queda marcado como sección con
    `aria-current="true"` (no `page`: la página es la carpeta), porque las
    carpetas cuelgan de él y una barra de pestañas siempre indica su sección;
    dónde se está exactamente lo dicen las migas (§24, con la carpeta actual
    como `aria-current="page"`) y el `h1`. «Cerrar sesión» en móvil es un botón
    de icono (`LogOut`, `secondary`, 44 × 44 px) con nombre accesible y `title`
    «Cerrar sesión» («Saliendo…» mientras sale); en escritorio, el botón con
    texto de siempre.
## Precisiones (2026-12-14, zoom del visor)

65. **Zoom con gestos en la previsualización** (imágenes y PDF; el texto no
    tiene zoom): Ctrl (o ⌘) + rueda, el pellizco del trackpad (que el navegador
    envía como Ctrl + rueda; en Safari, eventos `gesture*`) y el pellizco de dos
    dedos amplían **solo la previsualización**: dentro del contenedor
    desplazable se cancela el zoom de la página (oyentes no pasivos de `wheel`,
    `touchmove` y `gesture*`, hook `useZoomGestures`), y fuera de él (cabecera,
    barras) el navegador hace lo de siempre. El contenedor lleva
    `touch-action: pan-x pan-y`: un dedo desplaza de forma nativa y el
    navegador no pellizca. Un clic de rueda equivale a ×1,25; el trackpad
    sigue al gesto con suavidad. El punto bajo el cursor (o entre los dedos)
    se queda fijo. Doble clic o doble toque alterna entre el ajuste y un zoom
    mayor. Al cambiar de archivo el zoom vuelve al ajuste.
    - **Imagen**: barra «Controles de la imagen» (como la del PDF): Reducir,
      porcentaje editable, Ampliar y «Ajustar a la ventana» (`Maximize`). El 100 %
      es el tamaño real; ajustar es como antes (nunca agranda una imagen que
      cabe); de ahí a 800 %, con botones ×1,25. El tamaño se aplica a la propia
      `<img>` (el navegador la escala desde la imagen ya decodificada, sin
      volver a cargarla). Ampliada, se desplaza con un dedo, la rueda, las
      barras, ← → (§18) y, con ratón, arrastrando (cursor de mano). Doble clic:
      del ajuste al 100 % (al 200 % si ya cabía a tamaño real) y de cualquier
      otro zoom al ajuste. Un SVG sin tamaño propio no tiene zoom (controles
      deshabilitados).
    - **PDF**: mientras dura el gesto solo cambia el hueco de cada página y lo
      ya pintado se estira (borroso, como el visor del navegador); 150 ms
      después del último evento se vuelven a pintar nítidas las visibles ± 1.
      Cada página se pinta en un canvas auxiliar y se copia al terminar, así que
      al cambiar el zoom (también con los botones) no se queda en blanco.
      Doble clic: de cualquier zoom al 100 % y del 100 % al 200 %.
66. **El 100 % del PDF es «Ajustar al ancho»** (sustituye el porcentaje de §15 y
    §32, que era la escala del documento): el PDF siempre se abre al 100 %, en
    cualquier pantalla (900 px como mucho en escritorio, §32 y §50; el ancho
    disponible en móvil). El zoom va de 25 a 400 % de ese ajuste; si cambia el
    ancho, el zoom se conserva. Ampliar y Reducir suman o restan 10 puntos,
    como el navegador (110, 120…; desde 115, 120 o 110). El porcentaje es un
    campo editable (nombre «Zoom (%)», mismo tamaño que el de página, 44 px en
    móvil): admite «125», «125 %» o «62,5» y se aplica con Intro o al salir;
    fuera de 25–400 se acota y lo que no es un número vuelve en silencio al
    actual. «Ajustar al ancho» vuelve al 100 % y queda pulsado mientras lo está.
    La escala de pintado (ajuste × zoom) se acota a 0,0625–16 y el canvas sigue
    limitado a 2^24 píxeles (§15): a mucho zoom se pinta con menos resolución.

## Precisiones (2026-12-15, menú lateral)

67. **Carpetas del menú de escritorio** (complementa §8): la columna se queda a
    la vista al desplazar la página (`sticky`, alto de la ventana menos la
    cabecera). Inicio y las secciones (Transferencias, Papelera, Usuarios, Mi
    cuenta) no se encogen; si las carpetas no caben, solo su lista se desplaza,
    con un degradado abajo mientras quede más, y deja ver al menos dos. Si ni
    así cabe (ventana muy baja), se desplaza la columna entera. La carpeta
    abierta se trae a la vista dentro de la lista.
    - (Filtro, retirado por §122.)
    - **Sin carpetas**: bajo «Carpetas», el mismo caso que el Inicio vacío (§7):
      «No hay carpetas montadas.» (admin) o «Todavía no tienes acceso a ninguna
      carpeta.» (usuario). Solo cuando la lista ha llegado, no mientras carga ni
      si falla.
    - En móvil no cambia nada: las carpetas no están en la franja (§64).
68. **Orden de las carpetas compartidas** (los números, por su valor: ADR 0024 §16): por nombre sin distinguir mayúsculas
    ni acentos y, a igualdad, por el nombre exacto, como el explorador al
    ordenar por nombre. Lo aplica el servidor (`GET /shares`, `GET
    /admin/shares` y `list_shares` de MCP), así que el menú, el Inicio y la
    matriz de permisos coinciden. Antes, «documentos» iba detrás de «Ezequiel»
    (orden binario: mayúsculas primero).

## Precisiones (2026-12-17, visor de texto)

69. **Ancho del visor de texto** (complementa §6): con «Ajustar líneas» activado,
    el texto ocupa una columna centrada de **56,25rem como mucho**, el mismo
    límite que el PDF ajustado al ancho (§32, con la escala de escritorio §50).
    El margen lateral crece con la ventana (`max(1rem, (100% − 56,25rem) / 2)`),
    así el fondo y la barra de desplazamiento siguen a todo el ancho. Sin ajustar
    líneas se usa todo el ancho (margen de 1rem), porque quien lo desactiva quiere
    ver las líneas largas. En móvil y ventanas estrechas no cambia nada. Antes, las
    líneas ajustadas ocupaban todo el ancho de un monitor grande.

## Precisiones (2026-12-17, columnas del explorador)

70. **Anchos de las columnas** (complementa §20): Tamaño pasa de 7rem a **6rem** y
    Modificado de 11rem a **10rem**; Tipo sigue en 10rem y Nombre se queda con el
    resto (12rem como mínimo). Son los anchos justos para sus textos más largos
    con el margen de la celda: «Enlace no disponible», la cabecera «Tamaño» con su
    botón de orden y la fecha «30 sept 2026, 23:59». El ancho mínimo de la tabla
    baja de 44rem a 41rem (la suma de las columnas). A 1280 px, Nombre pasa de
    396 a 432 px. Ninguna columna se oculta: el listado muestra nombre, tipo,
    tamaño y fecha.

## Precisiones (2026-12-17, estados del visor)

71. **Estados del visor** (complementa §6): los mensajes del visor (sin vista
    previa, demasiado grande, fallo al cargar y archivo inexistente) usan la
    maquetación común de estados del explorador y del 404: icono en un círculo,
    título y texto centrados, borde continuo y «Descargar» como acción cuando
    hay archivo. El archivo inexistente se muestra como «Esta carpeta no existe»
    del explorador: «**Este archivo no existe**», «Puede que se haya movido,
    renombrado o eliminado.», icono `FileX` en tono neutro, sin descarga. El nombre
    ya está en la cabecera. Solo los fallos reales (no se pudo cargar o mostrar)
    van en rojo. Antes era «No encontrado» con un triángulo rojo, como si fuera
    un error.

## Precisiones (2026-12-17, icono de la Papelera)

72. **Color del icono en la Papelera**: como en el explorador,
    solo las carpetas llevan el icono en verde (`text-accent`); archivos y enlaces
    van en gris (`text-muted`). Antes todo iba en verde. Los iconos siguen siendo
    genéricos (archivo, carpeta, enlace): la papelera no recibe el tipo MIME.

## Precisiones (2026-12-20, repaso visual de Inicio y el explorador)

Repaso de Inicio y del explorador en claro y oscuro para quitar patrones de
plantilla: el acento aparecía en casi todo, la selección no se distinguía y el
Inicio repetía en cifras lo que ya mostraba el mosaico.

73. **Acento solo donde significa algo** (sustituye §72 y, en §51, el cuadrado de
    icono en `accent`): el acento queda para la acción principal, el elemento
    activo del menú, la selección y las insignias de permiso. Los iconos de
    carpeta van en `muted` como los de archivo: en las filas del explorador
    (`EntryIcon`), en la Papelera, en el selector de «Mover» y en el cuadrado de
    icono de las tarjetas del Inicio, que pasa a `muted` sobre `sidebar` siempre
    (el permiso lo dice la insignia; el montaje `ro` sigue con `FolderLock`).
74. **Fila seleccionada** (complementa §20; la barra de acento se quitó en §152): `bg-selection` sola apenas se
    distinguía (1.12:1 en claro, 1.16:1 en oscuro, frente a `surface`) y el paso
    del ratón usaba el mismo color al 60 %. Ahora la fila seleccionada (o
    resaltada tras crearla en móvil) añade una barra de acento de 3 px a la
    izquierda (`shadow-[inset_3px_0_0_var(--color-accent)]`) y el paso del ratón
    es un tono neutro (`hover:bg-fg/4`), distinto de la selección.
75. **Inicio sin saludo ni franja** (sustituye §51 en la franja y §60; el `h1` es «Inicio»
    desde §100): el `h1` es
    «Carpetas compartidas» (la pestaña sigue siendo «Inicio — Discodrilo»), con
    carpetas y sin ellas. Se retiran la franja de bienvenida, sus cifras
    (`homeSummary`) y la ilustración del Inicio: repetían lo que el mosaico ya
    enseña (número de carpetas, permiso y espacio libre de cada una). Mosaico,
    estados vacíos y la línea del admin (§52) no cambian. `FolderIllustration`
    queda solo para la carpeta vacía y pierde la prop `upload`.
76. **Pesos** (sustituye en §45 «todos los botones a `font-semibold`» y en §60
    el `h1` «en negrita»): los `h1` de página pasan a `font-semibold` (Inicio,
    explorador y `PageHeader`). `primary` y `danger` siguen en `font-semibold`;
    `secondary` y `ghost` pasan a `font-medium`, para que el primario destaque
    también por peso. El logotipo y la pantalla de acceso no cambian. La
    etiqueta «Carpetas» del menú lateral deja las mayúsculas y el espaciado
    (`text-xs font-medium text-muted`, en tipo oración) y se separa un poco más
    de lo de arriba (`mt-3`) que de sus carpetas.
77. **Texto de la insignia de permiso** (complementa §38; en Inicio, §115): el texto visible pierde
    el prefijo «Permiso:»: «Edición», «Solo ver» y, con montaje `ro`, «Solo
    lectura» (en tono de aviso si el permiso es `editar`; neutro si es `ver`).
    No es un verbo, para que no se lea como un botón. El texto completo de §38
    («Permiso: Editar (montaje de solo lectura)»…) sigue en `title` y para
    lectores de pantalla (`sr-only`). Tonos e iconos no cambian.
78. **Colores del tema oscuro**: acento, peligro y aviso eran los de Tailwind
    (`green-400`, `red-400`, `amber-400`) y se veían de neón sobre la gama
    Forest. Pasan a `accent` #5FC490, `accent-strong` #4CAF7D, `danger` #EF8B80
    y `warning` #E2B45A, con todos los pares de `DESIGN_SYSTEM.md` en AA. El
    borde de las insignias `accent` y `warning` baja del 60 % al 30 % (decorativo).
    El tema claro no cambia.
79. **Movimiento y detalles de navegador** (segunda opinión con Hallmark): la barra
    de progreso de subida avanza con `transform: scaleX()` en vez de `width`, y el
    botón flotante de subir se eleva con `translate` en vez de animar `bottom`;
    así ninguna transición recalcula el diseño. Los botones bajan 1 px al
    pulsarlos (`active`, solo transform) para que el toque se note en el móvil. La
    selección de texto (`::selection`, acento al 30 %) y las barras de
    desplazamiento (`scrollbar-color`, `control`) toman los colores del tema.
80. **Menú contextual del listado en escritorio** (complementa §22 y §25; aprobado
    el 2026-12-21): clic derecho, tecla Menú o Mayús+F10 sobre una fila del
    listado de una carpeta abren un menú con las acciones que ya existen, según
    permiso: Abrir · Descargar | Renombrar · Mover a… | Eliminar (en rojo). Con
    `ver` o montaje `ro`, solo Abrir y Descargar. No añade capacidades: es otra
    forma de llegar a las de la barra contextual, con su mismo límite de lote.
    - Sobre una fila fuera de la selección, esa fila pasa a ser la única
      seleccionada; sobre una fila de una selección múltiple, actúa sobre toda
      ella (Abrir y Renombrar solo con un elemento; cabecera «N elementos
      seleccionados»).
    - Solo en el listado de carpetas de escritorio. No en Inicio, Papelera,
      resultados de búsqueda, visor ni móvil (allí sigue el menú «⋯» y la
      pulsación larga). Fuera de las filas y sobre enlaces no disponibles queda
      el menú del navegador.
    - Se abre junto al puntero (desde el teclado, bajo la fila), anclado a la
      fila y sin salirse de la ventana. Foco en la primera opción; flechas,
      Inicio/Fin; Escape o Tab lo cierran y devuelven el foco a la fila; un clic
      fuera, desplazar o cambiar el tamaño de la ventana lo cierran.
    - Cada opción muestra el atajo del listado que hace lo mismo (Intro, F2,
      Supr; `aria-keyshortcuts`). Panel `surface` con borde `line`, `rounded-lg`
      y `shadow-lg`; opciones de 36 px; entrada de 150 ms solo con opacidad y
      escala desde la esquina del puntero.

## Precisiones (2026-12-22, revisión de requisitos)

81. **La barra no cambia de alto al seleccionar** (corrige §22 y §62): por debajo de
    1440 px, seleccionar una fila hacía saltar la barra contextual a otra línea y
    bajaba la lista. El segundo clic de un doble clic caía entonces en otra fila y
    abría una carpeta distinta. Ahora, en escritorio, la barra con selección se queda
    siempre en una línea y las etiquetas se reducen a su icono (con `title` y nombre
    accesible) según el ancho de la barra, no el de la ventana (`@container`):
    - por debajo de 49,5rem, Descargar, Renombrar, Mover y Eliminar («Descargar
      carpeta» se oculta con selección desde §149);
    - por debajo de 34rem, además, menos espacio entre botones.

    A 1440 px se ven todas. Medido entre 640 y 1920 px: mismo alto con y sin
    selección, sin desbordar.
82. **Sin conexión**: las peticiones se hacen siempre (`networkMode: "always"`),
    diga lo que diga `navigator.onLine`: el servidor suele estar en la red local y
    el navegador no sabe si se llega a él. Antes la pantalla se quedaba en
    «Cargando…»; ahora muestra «Servidor inalcanzable» con «Reintentar».
83. **Soltar algo que no se puede leer** (sin permiso, o movido mientras se
    soltaba): aviso de error y no se sube nada, en lugar de no decir nada.
84. **Ficha de usuario**: guardar un formulario ya no reinicia el otro. «Cambios
    guardados.» y «Permisos guardados.» se quedan a la vista y lo editado sin
    guardar no se pierde.
85. **Carpetas con punto** («Dr. House», «v1.0»): el servidor las tomaba por un
    recurso inexistente y al recargar o abrir el enlace respondía 404. Bajo `/s/`
    todo es ruta de la SPA; fuera de ahí, un último segmento con punto que no existe
    sigue siendo 404.

## Precisiones (2026-12-23, revisión visual)

86. **Avisos sin franja lateral** (corrige §31): los avisos en línea (`Alert`) y los
    toasts pierden el borde izquierdo de 4 px. El tono lo dan el fondo, el icono y la
    etiqueta para lectores de pantalla; los toasts conservan su contorno de 1 px.
87. **Menú lateral completo y contraíble** (complementa §8 y §67; solo escritorio): la
    columna va de arriba abajo de la ventana, con la marca en su parte superior, y la
    barra superior queda sobre el contenido. El botón «Menú lateral», arriba a la
    derecha de la columna, la contrae a 64 px (a escala 1): quedan el símbolo y un
    icono por elemento, en el mismo sitio, con su nombre como `title` y para lectores
    de pantalla; el contenido ocupa lo que se libera. Contraída, el símbolo es el
    botón que la despliega. Las carpetas comparten icono (los discos llevan otro desde
    §101) y se distinguen por el
    `title`. El ancho se anima
    150 ms, única excepción a §79. La elección se recuerda en el navegador
    (`localStorage`, sin datos del usuario). En móvil sigue la franja de iconos (§64).
88. **Logotipo completo en SVG**: símbolo y nombre son un solo dibujo (el nombre, en
    trazados de Geist 700), no una imagen con texto al lado. Va en línea para que el
    nombre siga el tema. Se usa en el menú desplegado, la barra superior de móvil y
    el login; `logo.svg` sigue siendo el símbolo (menú contraído y favicon).
89. **Usuario al pie del menú lateral** (corrige §46 y §64; solo escritorio; en móvil y
    con «Mi cuenta», §115): el nombre
    y «Cerrar sesión» dejan la barra superior. Al pie de la columna, siempre a la
    vista, hay un botón con la inicial en un círculo, el nombre y, si lo es,
    «Administrador»; con el menú contraído queda solo la inicial, en el mismo sitio, y
    el nombre va en el `title`. Al pulsarlo se abre un menú con «Cerrar sesión»:
    encima si está desplegado; si está contraído, a la derecha y con el nombre y el
    rol. Teclado y cierre como los demás menús (§80). «Saliendo…» se ve en la propia
    opción. La barra superior solo lleva ya el buscador, así que en escritorio no se
    muestra fuera del explorador. En móvil no hay columna: sigue el icono de «Cerrar
    sesión» en la barra (§64).
90. **Iconos de tipo de archivo** (completa §73): carpetas y archivos usan los
    Material Icons de Google en su tema Sharp, rellenos, que se distinguen mejor a
    20 px que las hojas de contorno anteriores, casi iguales entre sí. El PDF tiene
    icono propio. El vídeo es una pantalla con «reproducir» (desde el 2026-12-24; las
    rayas de la claqueta se emborronaban a 20 px). Se aplican en las filas del
    explorador, la búsqueda, la Papelera, el selector de «Mover» y las carpetas
    intermedias de las migas, siempre en
    `muted`. Botones, menús y navegación siguen con Lucide. Solo se copian los
    trazados que se usan (`FileIcon`), sin dependencia nueva; licencia Apache 2.0 en
    `docs/licenses/material-icons.txt`.
91. **Página «Transferencias» y panel que flota** (corrige §8, §58 y §64): la entrada
    del menú ya no abre el panel, lleva a `/transferencias`. Arriba, «En curso»: lo
    que esta pestaña está subiendo, con las mismas acciones que el panel. Debajo,
    «Historial»: las subidas terminadas del usuario, con su resultado (completada,
    cancelada o sin terminar), carpeta con enlace, tamaño y fecha, de 50 en 50 y con
    «Borrar historial» (ADR 0026, punto 29).

    El panel flota sobre el contenido y **no reserva sitio**: antes alargaba la lista
    y la página según su alto, y todo se movía al abrirlo, minimizarlo o cerrarlo. A
    cambio puede tapar la última fila mientras se ve; por eso se puede cerrar
    siempre, también con subidas en curso, que siguen (el contador del menú las
    cuenta), u ocultar tras un icono (§95). Vuelve solo al añadir archivos o si una subida falla o pide una decisión;
    no se muestra en «Transferencias», que ya lista lo mismo. Lo demás que flota (los
    avisos y, en móvil, el botón «Subir» y la barra de selección) se pone encima.
92. **Papelera sin desplegable** (corrige el selector de ADR 0025, punto 8): abre con
    lo eliminado en todas las carpetas y encima una fila de opciones redondeadas,
    «Todas» y una por carpeta con algo dentro, con su número de elementos. La elegida
    va en `accent`. Si no caben en una fila, las últimas quedan tras «+N más», que las
    despliega en el sitio («Ver menos» las recoge); la elegida siempre está a la
    vista. Son botones de radio nativos: se recorren con las flechas.

    «Vaciar papelera» (solo admin) vacía lo que se está viendo: con «Todas», la de
    todas las carpetas; con una elegida, solo la suya. La confirmación dice cuál de
    las dos es: «Vaciar la papelera de todas las carpetas», con cuántos elementos y
    carpetas y el botón «Vaciar todo», o el nombre de la carpeta. No hay selección de
    varios elementos. Con una sola carpeta editable no hay fila de opciones.

    Vaciar y borrar definitivamente un elemento piden confirmación con un aviso
    destacado (`Alert tone="warning"`): «No se puede deshacer. Lo que elimines aquí ya
    no se podrá restaurar.» Al terminar, otro aviso dice qué se eliminó.
93. **Buscador flotante con Ctrl+F e historial** (corrige el sitio del buscador y de los
    resultados de §39, §46 y §89, y el «sin atajos nuevos» de §46; en Inicio, corregido
    por §115): el campo ya no está
    siempre a la vista. En Inicio y en el explorador queda solo una lupa, en la línea
    del título; en móvil, en la barra superior. En escritorio la barra superior
    desaparece del todo. La lupa o Ctrl+F (⌘F) abren una barra que flota sobre la
    página, sin borde y sin mover el contenido. Ctrl+F funciona en todas las páginas con
    sesión; con el visor, un diálogo o el propio buscador abiertos no se intercepta y
    actúa la búsqueda del navegador (pulsarlo dos veces la abre).

    Vacía muestra las búsquedas recientes; al escribir, los resultados en el mismo
    panel. Intro busca sin esperar y, con los resultados a la vista, pasa al primero;
    las flechas recorren la lista; Escape borra lo escrito y, otra vez, cierra. También
    cierra un clic fuera, y el foco vuelve a donde estaba.

    En el explorador se busca en la carpeta compartida que se ve. Fuera de él, en todas
    las accesibles (RF-10, ampliado el 2026-12-24) o en una, que se elige en una fila de
    opciones que empieza por «Todas»; con una sola carpeta no se pregunta.
    - Buscar en todas son búsquedas independientes, una por carpeta, con la API de
      siempre: cada una con su autorización y sus límites (200 resultados y 10 s). El
      navegador las lanza de dos en dos, porque el servidor atiende 4 entre todos los
      usuarios y la espera de turno gasta los 10 s (ADR 0024).
    - Los resultados van agrupados por carpeta y salen según termina cada una. De cada
      una se ven 8 y «Ver los N de…» la elige, sin repetir la petición: así una carpeta
      con muchos no esconde las siguientes.
    - Si falla una, lo dice en su sitio con «Reintentar» y las demás se ven igual.

    El historial se guarda solo en el navegador (`localStorage`), separado por usuario:
    ni en el servidor ni en SQLite, porque es una comodidad y no un dato de la
    aplicación. Guarda el identificador de la carpeta (o que fue en todas, que no sale en
    el explorador) y el texto, hasta 20 búsquedas sin
    repetir, al pulsar Intro, abrir un resultado o repetir una; no al escribir. Se
    muestran 8, solo de carpetas a las que se tiene acceso, y se pueden quitar una a una
    o todas («Borrar historial»; en el explorador, las de esa carpeta). Cerrar sesión no
    lo borra: en un equipo compartido queda en ese perfil del navegador.
94. **Menú contextual en la cabecera y en cualquier carpeta, y sin el del navegador**
    (corrige el alcance de §80: ya no es solo sobre las filas ni deja el del navegador
    en el resto). Sigue sin añadir capacidades, solo otra forma de llegar a ellas:
    - Cabecera de columnas del listado: con algo seleccionado, el menú de toda la
      selección; sin nada, el de la carpeta abierta: Seleccionar todo | Nueva carpeta
      (con `editar`) · Descargar carpeta. En una carpeta vacía, que no tiene
      cabecera, sale sobre la zona de soltar con Nueva carpeta. Con el teclado, desde
      los botones y la casilla de la cabecera. Escape devuelve el foco al control
      pulsado o a la fila activa.
    - Tarjetas de Inicio, carpetas del menú lateral y migas: Abrir · Nueva carpeta
      (con `editar`) · Descargar carpeta. Una carpeta compartida no se renombra, mueve
      ni elimina desde la aplicación. Nueva carpeta la crea dentro de la pulsada, sin
      salir de la página: el título del diálogo dice en cuál y un aviso lo confirma. Un
      fallo al preparar el ZIP sale como aviso.
    - Cuando no se abre sobre una fila, el menú lleva encima el nombre de la carpeta.
    - El menú del navegador se quita en toda la aplicación (también en el inicio de
      sesión). Dos excepciones: los campos de texto, donde sirve para pegar, y la
      pulsación larga con el dedo, con la que se selecciona texto y se abren enlaces.
    - Los resultados de búsqueda, la Papelera y el visor siguen sin menú propio.
95. **Panel de subidas oculto tras un cocodrilo** (corrige el minimizado de §58 y §91): el
    panel minimizado ocupaba casi lo mismo que abierto con una subida. Ahora tiene dos
    botones:
    - **Ocultar** (solo con algo en curso): queda abajo a la derecha un botón redondo de
      52 px con un cocodrilo que asoma del agua, una flecha que sube y un anillo con el
      progreso total. Al pasar el ratón dice «2 de 3 completadas · 40 %». Al pulsarlo
      vuelve el panel. Se queda quieto si lo que falta está en pausa o espera una decisión.
    - **Cerrar**: no queda nada en pantalla, como el «Ocultar» de §91.

    Al terminar todo, el cocodrilo pasa a un ✓ y se va a los 4 segundos. Si una subida
    falla o choca con un archivo, el panel se abre solo; también si se ocultó después del
    fallo y ya no queda nada en marcha, para no acabar con un ✓ que no es cierto. En móvil,
    el botón «Subir» queda encima; la barra de selección va abajo y es el cocodrilo el que
    se pone sobre ella. Es un SVG en línea animado con CSS, sin dependencias; con movimiento
    reducido no se anima, pero el anillo sigue avanzando.
96. **Avisos con tiempo, Notificaciones y Ajustes** (los avisos corrigen §20–27 en su
    aspecto; lo demás es de RF-12, ADR 0031):
    - **Avisos (toasts)**: tarjeta con borde `line`, icono con el color del tono y, abajo,
      una barra con el tiempo que queda; sin franja de color a un lado. Éxito 5 s; error e
      información 9 s. El tiempo se detiene con el ratón o el foco encima y con la pestaña
      oculta. En táctil se quitan deslizando. Hay un tono nuevo, información, que admite
      una acción («Ver»). Las ideas son de react-toastify, sin la dependencia: el
      componente propio ya resolvía las regiones vivas y no lleva CSS aparte. Con
      movimiento reducido no hay barra ni animación, pero duran lo mismo.
    - **Notificaciones** (solo admin; su sitio, en §115): un elemento más del menú lateral, con su icono y
      un contador, que abre un panel al lado; en móvil, un botón en la cabecera y el panel
      debajo. El aviso emergente sale una vez por versión y navegador; el contador sigue
      hasta abrir el panel. Lo ya visto se guarda en `localStorage`: es una comodidad de
      quien mira, no un dato de la aplicación.
    - **Ajustes** (`/admin/ajustes`, solo admin): versión instalada y última, «Buscar
      ahora», interruptor del aviso y si se puede actualizar desde Discodrilo.
    - **Actualizar**: confirmación que dice que se cerrará para todos; después, un diálogo
      que no se puede cerrar hasta que el servidor vuelve, y la página se recarga sola. Si
      en esa pestaña hay subidas en curso no se recarga: lo ofrece un aviso. Sin el script,
      «Cómo actualizar» muestra las órdenes para copiarlas.
    - En la franja móvil el admin tiene seis iconos: por debajo de 416 px, el activo no
      muestra su texto (sustituido por §114).

## Precisiones (2026-12-25, 1.1.2)

97. **Logotipo nuevo** (corrige el dibujo y el favicon de §88): el símbolo es ahora el
    cocodrilo de las subidas (§95), de frente y asomando del agua, y no el perfil
    anterior: la marca y la animación son el mismo personaje. El nombre y los sitios
    donde se usa no cambian. El favicon deja de ser `logo.svg`: a 16 px el agua y los
    ojos se emborronaban, así que `favicon.svg` es una versión sin agua, con los ojos más
    grandes y las formas ajustadas a los píxeles de ese tamaño.
98. **Actualizar** (corrige §96, ADR 0032): sin botón «Actualizar», diálogo de espera ni
    recarga sola. «Cómo actualizar» abre una guía por pasos; cada orden tiene su «Copiar» y
    un nombre accesible propio. El foco empieza arriba, y no en «Entendido», para que la
    guía no se abra por el final. Si el servidor vuelve con otra versión, un aviso ofrece
    «Recargar»; con la guía abierta espera a que se cierre.

## Precisiones (2026-12-25, 1.2.0)

99. **Carpetas y discos** (corrige §52 y §96, ADR 0034): las carpetas se eligen en la web. El
    Inicio ya no explica cómo montarlas: lo dicen «Discos» y el selector sin discos.
    - **Selector**: el mismo en «Añadir carpeta» y en la bienvenida, con las migas de
      «Mover a…». Se añade la carpeta abierta, y el botón la nombra («Añadir «Familia»»).
      Lo que no se puede añadir sigue en la lista, con el motivo; lo que contiene una
      carpeta añadida se puede abrir para elegir otra dentro.
    - **Quitar** pide confirmación, pero no es un botón rojo: no borra nada, y el diálogo
      lo dice.
    - **Ajustes** tiene tres secciones, en este orden: Carpetas, Discos y
      Actualizaciones.
    - **Inicio**: la línea del admin bajo el mosaico dice cuántas carpetas montadas hay
      sin añadir, con enlace a Ajustes. Vacío, ofrece «Añadir carpeta».

## Precisiones (2026-12-26, 1.2.1)

100. **Inicio con discos y carpetas** (corrige §75, ADR 0034 §11–13; a petición; el poco
    espacio y la insignia, en §104 y §115): el `h1`
    vuelve a ser «Inicio» y debajo hay dos grupos, «Discos» y «Carpetas». Un grupo vacío no
    sale.
    - **Disco**: tarjeta ancha con un disco grande a la izquierda, nombre, permiso, barra de
      uso y «X libres de Y». Lo ve quien tiene permiso sobre él. Con menos del 10 % libre,
      la barra pasa a rojo y lo dice: «Casi lleno».
    - **Carpeta**: la tarjeta de siempre, con «En Disco D». El espacio libre solo sale si no
      se ve lo que la contiene, porque ahí ya está.
    - La línea del admin distingue discos y carpetas montadas sin añadir, y no cuenta las que
      ya se ven desde su disco.
101. **Menú lateral con discos** (corrige §67 y §87): «Discos» y «Carpetas» son dos listas
    con su título, y una línea las separa de las secciones. Las dos se desplazan juntas
    (sin filtro y plegables desde §122). Un disco lleva
    icono de disco en todas partes: menú (también contraído), Inicio, Ajustes, permisos y
    «Mover a…».
102. **Ajustes y permisos** (corrige §99):
    - El selector deja añadir una carpeta aunque su disco ya esté añadido, o al revés. Lo
      añadido lo dice y se puede abrir. Solo no se puede abrir lo que el servidor no puede
      leer.
    - Cada fila dice qué es: «Disco entero», «Disco D › Trabajo» o, si está montada aparte,
      «En Disco D». En «Discos», una carpeta montada aparte solo sale si no está su disco.
    - Al quitar algo contenido en otro, el diálogo dice que se seguirá viendo ahí dentro.
    - Al dar permiso sobre un disco, la ficha del usuario avisa de que incluye todas sus
      carpetas y nombra las que se comparten aparte.
    - **«Cómo conectar otro disco»** (antes «Añadir un disco», §149; la orden completa, en §153 y §154): guía que, con la ruta y el nombre, escribe la línea de
      `docker run` o de Compose para copiarla. Se calcula en el navegador y no se envía: la
      ruta es del host. Montar sigue siendo cosa del admin (sin acceso a Docker, ADR 0032).
103. **Dos vistas de carpetas y selección sin casillas** (corrige §22, §25 y §74 para las
    carpetas; a petición):
    - (Lista y el plegado, corregidos por §109 y §111; el nombre en móvil y cuándo sale
      «Vista», por §130 y §131.)
    - **Cuadrícula** (inicial): las carpetas en tarjetas con nombre y fecha, 4 por línea en
      escritorio y 2 en móvil, y debajo los archivos en la tabla. Se ven 8 (4 en móvil) y
      «Ver las N carpetas» muestra el resto; plegarlas quita de la selección las que dejan
      de verse. **Lista**: todo en una tabla, primero las carpetas. Los archivos van en
      tabla en las dos: sin miniaturas.
    - El control «Vista», dos opciones unidas, está a la derecha en la línea de «Subir»; en
      móvil, en la de «Descargar carpeta». En escritorio deja su sitio a las acciones
      mientras hay selección. La elección vale para todas las carpetas y se guarda en el
      navegador, como la del menú (§87).
    - **Las carpetas no tienen casilla.** Un clic selecciona solo esa; Ctrl añade o quita;
      Mayús, un rango; doble clic abre (desde §142, también un clic en el nombre). En móvil, pulsación larga y después toques, o
      «Seleccionar» en «⋯». Seleccionada, el icono pasa a un círculo con ✓, sobre
      `selection` y con borde de acento en las tarjetas. Los archivos conservan la casilla
      y la de la cabecera marca solo archivos; Ctrl+A, todo.
    - El teclado de §25 vale en las tarjetas, con las flechas en las dos direcciones.
      Tarjetas y tabla son dos rejillas, cada una con su parada de tabulador; la selección
      es una.
    - **Búsqueda en todas** (§93): lo que se encuentra por un disco y por una carpeta suya
      sale una vez, en la carpeta más interior. «Ver los N de…» cuenta todos los de esa.

## Precisiones (2026-12-27, pulido)

104. **Cuándo queda poco espacio** (corrige §100): con menos del 10 % **y** menos de 50 GB
     libres. En un disco grande, el 10 % son cientos de GB y el aviso sobraba.
     - La misma regla en Inicio y en «Discos» de Ajustes, que ahora también lo dice: barra
       en rojo y «Casi lleno».
     - La tarjeta de una carpeta avisa igual: «Poco espacio: 18 GB libres».
     - La regla la aplica el servidor (`low_space`, también en el MCP), que es quien conoce
       el tamaño del disco: así vale entera para una carpeta sin decir cuánto mide el disco
       que la contiene.
105. **Orden de las subidas** (complementa §48): primero lo que pide una decisión, luego los
     errores, después lo que está en marcha, en pausa o en cola, y al final lo completado.
     Pausar o reanudar ya no cambia una subida de sitio: el botón se movía bajo el ratón.
106. **Pantallas que decían de más o de menos**:
     - Una carpeta que no existe no enseña permiso ni recuento junto al título.
     - Un archivo de texto vacío lo dice: «El archivo está vacío».
     - En las migas (§24), la flecha va detrás de cada nivel: al partirse en dos líneas,
       ninguna empieza por ella.
     - «Elige tus carpetas» (§99) ofrece «Continuar» también si ya había algo añadido al
       abrirla; «Ahora no» queda para cuando no hay nada.
     - Al recargar, el menú lateral (§101) lleva a la vista la carpeta abierta cuando llega
       la lista.
     - La Papelera usa los iconos por tipo de §90. El servidor no guarda el tipo de lo
       eliminado: se deduce de la extensión.
     - Singular y plural concuerdan en los resúmenes («No se pudo procesar 1 elemento»).
107. **Tabla de archivos** (corrige §70 y §103):
     - Si no cabe, se oculta la columna «Tipo» antes que obligar a desplazarse a lo ancho.
       El tipo lo siguen diciendo el icono y la extensión, como en la lista de móvil. Se
       mide la caja, no la ventana: depende de si el menú está contraído.
     - El nombre entero está en el `title`.
     - Sin archivos en la carpeta no hay columna de casillas, que quedaba vacía. Depende de
       toda la carpeta, no de lo cargado, para que las columnas no salten.
     - En Cuadrícula, la tabla lleva borde inferior mientras se desplaza; sin él parecía
       cortada.
108. **Subidas a medias en «Transferencias»** (amplía §91; servidor en ADR 0026 §30). Tras
     recargar o desde otro navegador decía «No hay subidas en curso» y el destino seguía
     ocupado hasta 24 horas.
     - Apartado «A medias», solo si hay alguna: carpeta, lo subido y hasta cuándo se guarda,
       con «Elegir el archivo para seguir» y «Cancelar». El navegador no puede volver a leer
       el archivo por su cuenta: hay que elegirlo otra vez.
     - Con otro tamaño no sigue y dice los dos. Con otro nombre, o con una fecha distinta de
       la que recuerda ese navegador, pregunta antes: si el contenido no es el mismo, el
       archivo quedaría mezclado.
     - Lo ya subido entero no pide el archivo: un conflicto se decide ahí y lo que quedó sin
       guardar ofrece «Terminar».
     - Sin permiso para subir a la carpeta, o si ya no está, solo se puede cancelar.
     - Lo que se envía desde otra pestaña o dispositivo sale en «En curso», sin más acción
       que cancelar. Una subida recién cortada pasa ahí unos segundos antes de «A medias».
     - Cancelar pide confirmación: borra lo subido, quizá desde otro dispositivo.
     - El rechazo por destino ocupado lo dice y enlaza a «Transferencias». No se cuenta de
       quién es la otra subida.
109. **Carpetas y archivos, siempre en sitios separados** (corrige §103 y §107; a petición el
     2026-12-27). En Lista iban juntos en una tabla y las carpetas, sin casilla al lado de
     archivos que sí la tienen, parecían no poder seleccionarse.
     - «Vista» solo cambia las carpetas: tarjetas en Cuadrícula o su propia tabla en Lista.
       Debajo, la tabla de archivos es la misma en las dos. Cada parte lleva su encabezado,
       «Carpetas» y «Archivos»; sin carpetas, la tabla de archivos va sola y sin él.
     - La tabla de carpetas no lleva casillas, tipo ni tamaño: solo nombre y fecha, con
       «Modificado» en la misma vertical que en la de archivos. Con muchas se pliegan
       (§111).
     - La casilla queda solo en la tabla de archivos, que ya no depende de si los hay.
     - Ordenar desde cualquiera de las dos cabeceras vale para ambas: el orden es uno.
     - Las dos se desplazan juntas, y cada una lleva el borde inferior de §107. El teclado
       y los rangos con Mayús pasan de una a otra.

## Precisiones (2026-12-28, propuestas de uso)

Aprobadas por el usuario a partir de maquetas. Descartada la de fotos en cuadrícula: los
archivos siguen siempre en tabla y «Vista» solo cambia las carpetas (§109).

110. **Un solo botón para ordenar** (corrige §62, §81 y §109): a la izquierda de «Vista», en
     las dos vistas, dice el orden actual y abre un menú con todos. El
     selector «Ordenar por» salía o no según hubiera cabeceras de columna, así que ordenar
     cambiaba de sitio.
     - Nombre (A–Z y Z–A), más recientes y más antiguas primero; con archivos en la
       carpeta, también más grandes, más pequeños y tipo. Las cabeceras de las tablas
       siguen ordenando. Los empates van siempre de la A a la Z, así que con «Más grandes
       primero» las carpetas, que no tienen tamaño, no salen al revés.
     - La barra no se parte en dos líneas: según se estrecha se quedan en icono, con su
       nombre en el `title`, el orden, «Descargar carpeta» y «Nueva carpeta».
111. **Las carpetas se pliegan en las dos vistas** (corrige §103 y §109; corregido por
     §120 si no hay archivos): con muchas, los
     archivos quedaban fuera de la vista en Lista, sin nada que dijera que estaban debajo.
     - Se ven 8 (en móvil, 4 en Cuadrícula y 8 en Lista) y «Ver las N carpetas» o «Ver
       menos».
     - Al desplegar, el foco va a la primera que aparece. Se despliega solo si una plegada
       queda seleccionada o recibe el foco; al plegar, lo que se oculta deja de estar
       seleccionado.
     - Con las carpetas plegadas se piden más páginas hasta que llegan archivos.
112. **Permisos sin guardar** (complementa §102): un cambio en la matriz no se distinguía de
     lo guardado y se perdía al salir de la página sin avisar.
     - La fila cambiada se marca y dice lo que había («Antes: Editar»). Al pie, una barra
       con cuántos cambios hay, qué pasará («pablo dejará de ver «Fotos»»), «Descartar» y
       «Guardar permisos». Lo que pasará cuenta el acceso que da el disco y el montaje de
       solo lectura.
     - Los avisos (abajo a la derecha desde `sm`) salen encima de la barra: tapaban
       «Guardar permisos».
     - Salir de la página pregunta: «Seguir aquí» o «Salir sin guardar». Al cerrar o
       recargar pregunta el navegador. Al cerrar sesión, ver §118.
     - Lo no cambiado sigue lo guardado, aunque se modifique desde otra sesión.
     - Para retener la navegación, la SPA usa el router de datos de react-router
       (`useBlocker`), sin dependencia nueva. Un fallo de la propia interfaz muestra
       «Algo ha fallado», con «Recargar», y no la página en inglés del router.
113. **Eliminar se deshace en lugar de preguntarse** (sustituye §40 y corrige ADR 0025 §5):
     ir a la papelera no pierde nada, así que el diálogo solo añadía un paso que se acepta
     sin leer.
     - El aviso «Se movieron 3 elementos a la papelera.» lleva «Deshacer» durante 10 s.
       Restaura con la API de siempre, uno a uno, y dice el nombre nuevo si el sitio ya
       estaba ocupado. Un doble clic no lo repite. Después sigue estando en la Papelera.
     - Solo hay diálogo si algo no se pudo eliminar, con el motivo de cada uno.
     - «Eliminar definitivamente» sin pasar por la papelera sale del explorador: es lo
       único que no se podría deshacer. Queda en la Papelera, solo para el admin, y sigue
       preguntando. El endpoint no cambia.
     - Los avisos de éxito admiten una acción (corrige §96); con ella duran 10 s.
114. **Barra de secciones al pie en móvil** (sustituye §64 y, en móvil, §96): los iconos sin
     nombre arriba obligaban a adivinar y quedaban lejos del pulgar.
     - Fija al pie, con icono y nombre: Inicio, Transferencias, Papelera (§42) y, para el
       admin, Usuarios y Ajustes. El contador de subidas va en la esquina del icono.
     - Dentro de una carpeta, Inicio sigue marcado como sección.
     - Ocupa su sitio, así que no tapa la última fila. Lo que flota va encima y los avisos
       salen arriba, bajo la cabecera.
     - La cabecera queda con la marca, la lupa, Notificaciones (admin) y el usuario.
115. **Inicio, menú lateral y usuario** (corrige §42, §73, §77, §89, §93, §96 y §100):
     - En escritorio, Inicio tiene un campo «Buscar archivos y carpetas» con el atajo a la
       vista, que abre el buscador de §93. Una lupa sola no se veía como lo principal.
     - «Mi cuenta» pasa al menú del usuario, con «Cerrar sesión». En móvil ese menú está en
       la cabecera.
     - Notificaciones va al pie del menú lateral, junto al usuario: no es una sección.
     - En Inicio, la insignia de permiso solo sale cuando no se puede editar. Repetida en
       todas las tarjetas, no destacaba la excepción.
116. **Conflicto con los dos archivos a la vista** (ADR 0008, ADR 0026 §31): el diálogo pedía
     elegir sin decir cuál era más nuevo.
     - Compara tamaño y fecha del que está y del que se sube. Si no se conocen, dice solo
       que ya hay un archivo con ese nombre.
     - Tres opciones, cada una con lo que pasará: «Guardar los dos», «No subirlo» y
       «Reemplazar el que está», que avisa de que se pierde para siempre. La primera es la
       que no pierde nada y lleva el foco.
     - «Aplicar a todos» dice cuántos son. «Cancelar subida» y Escape no suben nada.
     - El siguiente conflicto sale en el mismo sitio: el segundo clic de un doble clic no
       cuenta, para no reemplazar otro archivo sin haberlo visto.
117. **«Usuarios» dice quién ve qué** (corrige §53 y §57): la tabla solo daba un recuento.
     - «Editar: Documentos, Fotos» y «Solo ver: Películas»; con más de 5, solo cuántas
       («Editar: 10 carpetas»): todas están ya en su ficha. «Acceso total» para un admin
       y «Sin acceso» si no tiene nada.
     - «Borrar usuario» pasa a un menú «⋯», detrás de «Cambiar datos y permisos»: era lo
       más llamativo de cada fila. Sigue pidiendo confirmación.
     - Mismas consultas que §53; el servidor no cambia.
118. **Nada sin guardar se pierde sin avisar en la ficha de usuario** (corrige §112): solo se
     vigilaban los permisos, y al cerrar sesión ni eso.
     - «Guardar datos» se activa solo si cambia el nombre o el rol. Antes, sin cambios, decía
       «Cambios guardados».
     - Salir con el nombre o el rol a medias pregunta como con los permisos; si hay de los
       dos, una sola pregunta los nombra. Una contraseña a medio escribir no cuenta.
     - «Cerrar sesión» con cambios pregunta antes de cerrarla. Si la sesión caduca no se
       pregunta: ya no hay con qué guardar.
     - Pasar a administrador con permisos sin guardar pregunta antes: un administrador no
       los usa y se descartan. Si el guardado falla, siguen ahí.
     - El aviso es uno para toda la aplicación (`UnsavedChangesProvider`), porque
       react-router solo admite un `useBlocker` a la vez. El servidor no cambia.
     - Con la barra de permisos a la vista, abrir el menú del usuario ya no desplaza la
       página: el sitio que se reserva para ella (§112) es solo del contenido.
119. **No se ofrece borrar al único administrador** (complementa §61 y §117): el menú «⋯» lo
     ofrecía, pedía confirmación y el servidor siempre lo rechazaba.
     - «Borrar usuario» sale desactivado, con el motivo debajo: «Es el único
       administrador.». Con el teclado se llega a la opción, para poder leerlo.
     - Se calcula con la misma lista de la página. Si está anticuada, sigue el 409 del
       servidor (RF-3), que no cambia.
120. **Sin archivos, todas las carpetas a la vista** (corrige §111): se pliegan para dejar
     sitio a los archivos; en una carpeta que solo tiene carpetas, plegarlas dejaba la
     pantalla casi vacía.
     - Se decide con los totales del servidor, así que vale también con el listado a medio
       cargar. No sale «Ver las N carpetas», y las páginas se piden al desplazarse.
     - En cuanto hay un archivo, se aplica §111.
121. **Un solo botón principal por página** (complementa §73): en la ficha de usuario, «Mi
     cuenta» y el visor había varios verdes a la vez y no se sabía cuál era el importante.
     - Ficha de usuario: «Guardar datos» es principal solo con cambios. «Restablecer
       contraseña» es secundario.
     - «Mi cuenta»: el principal es «Cambiar contraseña». «Crear token» es secundario.
     - Visor sin vista previa: el principal es el «Descargar» de la barra, siempre en el
       mismo sitio. El del mensaje es secundario.
122. **Discos y carpetas del menú, sin filtro y plegables** (corrige §67, §87 y §101; a
     petición): el campo «Filtrar…» y la barra de desplazamiento pesaban más que las
     propias carpetas.
     - Sin filtro. A cambio caben más: filas de 36 px casi juntas (las secciones siguen en
       40 px) y cada título dice cuántos hay («Carpetas 10»).
     - Si hay discos y carpetas, cada título pliega lo suyo. Se recuerda en el navegador,
       como el ancho del menú. Si lo abierto está en un grupo plegado, su fila sigue a la
       vista. Con uno solo de los dos no hay nada que plegar.
     - Con el menú contraído a iconos no hay títulos: se ven todos.
     - La barra de desplazamiento es fina y en reposo no se ve. Aparece con el ratón encima
       o el foco del teclado dentro, sin mover nada: va en el margen de la columna. En
       reposo, el degradado dice que hay más; lo abierto se trae a la vista por encima de él.
     - Con varias decenas de carpetas toca desplazarse: el buscador general busca dentro de
       ellas, no por su nombre.
123. **Cabecera de la ficha de usuario**: el enlace «← Usuarios», en verde, destacaba tanto
     como el nombre.
     - «‹ Usuarios» va encima, discreto; en acento solo al pasar el ratón. En móvil mide
       44 px de alto.
     - Debajo, la inicial en un círculo, como al pie del menú (§89), el nombre como título
       y «Creado: …» bajo él, en vez de al otro extremo.
124. **Cancelar una subida pregunta si se pierde algo** (complementa §91): la «✕» está junto a
     «Pausar» y un clic de más tiraba lo ya subido.
     - Pregunta si ya hay una parte en el servidor o si solo falta decidir un conflicto. Dice
       cuánto se ha subido y que el archivo del dispositivo no se toca. Sin nada subido,
       cancela sin preguntar.
     - La subida sigue mientras tanto. Si termina con la pregunta abierta, se cierra sola.
125. **Mover a donde ya hay otro con ese nombre** (complementa §116; ADR 0025 §19): solo decía
     que había fallado.
     - «Ya existe «acta.txt»», con «Guardar los dos» como principal y un ejemplo del nombre
       que tendrá. Lo demás ya se ha movido y se cuenta debajo. No se ofrece reemplazar.
     - Los conflictos que no son del nombre (una carpeta que se comparte por separado) siguen
       en el resumen, con su motivo.
126. **«Deshacer» tras mover** (como §113 al eliminar): en el aviso y en el resultado, si algo
     se movió.
     - Vuelve a su carpeta con el nombre que tenía, aunque al mover se le hubiera cambiado. Si
       mientras tanto otro lo ha ocupado, vuelve con otro nombre y se dice cuál.
     - Si alguno no puede volver, dice cuántos volvieron y por qué no el resto.
127. **Token recién creado** (complementa §121): «Copiar» es el botón principal y «Ya lo he
     copiado», el secundario. Se muestra una sola vez y lo importante es copiarlo.
128. **Aviso al perder la extensión**: al renombrar un archivo, si el nombre nuevo quita o
     cambia la extensión, se avisa debajo del campo. No lo impide.
     - No cuentan las mayúsculas (`.JPG`), las carpetas ni lo que no parece extensión
       («Informe 1.5»).
129. **«Descargar» en el menú «⋯» de una carpeta** (complementa §80): en móvil solo salía en
     los archivos. La carpeta se descarga en ZIP, igual que desde el menú contextual de
     escritorio y con sus mismos límites.
130. **Nombre de la carpeta en dos líneas, en móvil** (corrige §103): con dos tarjetas por
     línea se cortaban nombres cortos («Facturas 2024»). La fecha se mantiene. En escritorio
     sigue en una línea.
131. **«Vista», solo si hay subcarpetas** (corrige §103): los archivos van siempre en su tabla
     (§109), así que sin carpetas el control no cambiaba nada. El botón de orden se queda.
132. **Casillas y botones de opción con los colores del tema**: sin marcar, en oscuro, eran del
     gris del navegador.
     - Borde `control` sobre `surface`; marcados, `accent` con la señal en `on-accent`.
     - Con los colores forzados del sistema (contraste alto) se usan los del navegador.
133. **Contorno de foco entero** (complementa §25): en el menú lateral y en la primera fila del
     explorador se cortaba por un lado, porque la columna o la caja recortan lo que se sale.
     - La regla general pasa a la capa `base`. Antes ganaba siempre y anulaba los ajustes de
       cada componente.
     - Donde algo recorta, el contorno va hacia dentro.
134. **La misma palabra para lo mismo** (corrige los textos de §44, §62, §99, §102, §117 y
     §119): la web alternaba «borrar» y «eliminar», y «crear» y «nueva».
     - Usuarios y archivos se eliminan. «Borrar» queda para el historial de subidas y las
       búsquedas.
     - Lo que abre el diálogo dice «Nueva carpeta»; lo que la crea, «Crear».
     - La sección «Carpetas» de Ajustes pasa a «Discos y carpetas», porque también lista
       discos enteros. Los avisos del servidor que remiten a ella la nombran igual.
     - Carpeta vacía: «Suelta archivos aquí o pulsa Subir». Permisos: «Ninguno: no ve el
       disco o la carpeta».
     - Tamaños en MB, como en el resto de la web: el visor decía «1 MiB».
135. **Ver la contraseña**: un botón con un ojo dentro del campo la muestra y la vuelve a
     ocultar, al entrar, al crear el administrador o un usuario, al cambiarla y al
     restablecerla.
     - Empieza siempre oculta y cada campo tiene su botón. Pulsarlo no quita el foco ni
       mueve el cursor.
     - A la vista es un campo de texto: sin corrector ortográfico, que en algunos navegadores
       envía lo escrito a un servicio externo. El botón propio de Edge se oculta.
136. **El error sustituye a la ayuda del campo**: salían los dos, uno debajo del otro, y casi
     siempre decían lo mismo. Al corregirlo vuelve la ayuda.
137. **Un solo icono de carpeta** (corrige §73 y §101): el relleno del explorador, también en
     el menú lateral y en las tarjetas de Inicio, que usaban el de contorno. En Inicio, el
     montaje `ro` ya no cambia el icono: lo dice la insignia. Los botones y los estados vacíos
     siguen con iconos de contorno.
138. **Papelera sin filtro si no hay nada que filtrar** (corrige §92): con lo eliminado en una
     sola carpeta, «Todas» y esa carpeta enseñaban lo mismo. Sale con dos o más, o si se ha
     elegido una carpeta vacía y hay algo en otra.
139. **«Crear usuario» lleva al primer error** (complementa §136): el botón está al final, bajo
     los permisos. Si faltaba el nombre o la contraseña, el error salía arriba, fuera de la
     vista, y parecía que el botón no hacía nada. Ahora el foco va al primer campo con error y
     la página sube hasta él.
140. **Sitio para el contorno de foco** (complementa §133): al recorrer la página con el
     teclado, el control quedaba pegado al borde de la ventana, con el contorno cortado, o en
     móvil bajo la barra de secciones. Al enfocarlo, la página deja un margen a los dos lados.
141. **La mano, donde se puede pulsar**: los navegadores dejan la flecha en los botones, así que
     nada distinguía lo que hace algo de lo que solo informa.
     - Mano en todo lo que actúa con un clic: botones, enlaces, menús, desplegables, cabeceras
       que ordenan, casillas con su etiqueta y nombres de carpetas y archivos (§142).
     - Flecha en los textos y en el fondo de filas y tarjetas, que solo selecciona. «Prohibido»
       en lo desactivado. En la imagen ampliada, la de agarrar (§65).
     - Es una regla en `index.css`, sin clases en cada componente.
142. **Un clic en el nombre abre** (corrige §103): solo abría el doble clic, y nada lo decía.
     - El nombre se subraya al pasar por encima. El resto de la fila o la tarjeta selecciona
       como antes, y el doble clic sigue abriendo.
     - Con Ctrl o Mayús, el nombre también selecciona. Abrir por el nombre no cambia la
       selección.
     - Quien haga doble clic en el nombre abre con el primero: el segundo no cuenta, porque
       caería en lo que aparece debajo (otra carpeta o un botón del visor).
     - Lo que no se puede abrir (un enlace no disponible) no lleva mano ni subrayado. En
       móvil no cambia: un toque abre.
143. **Descargar la carpeta en móvil** (corrige §62 y §110): con archivos marcados seguía
     «Descargar carpeta» encima, junto al «Descargar» de la selección, y se podía bajar todo
     queriendo bajar uno.
     - Con selección se oculta. Sin ella dice «Descargar todo»; si no cabe, «Descargar» y, en
       las pantallas más estrechas, solo el icono. En escritorio no cambia.
144. **Cerrar sesión con subidas sin terminar pregunta** (complementa §118 y §124): las
     cancelaba sin decirlo.
     - «Seguir aquí» o «Cancelar subidas y salir». Dice que se pierde lo ya subido y que los
       archivos del dispositivo no se tocan. Cuentan también las que tienen un error, que
       aún se podían reintentar.
     - Con cambios sin guardar además, una sola pregunta para las dos cosas.
     - Cerrar sesión sigue cancelándolas (ADR 0026 §28).
145. **El buscador encuentra las carpetas compartidas por su nombre** (corrige §93 y §122):
     buscaba dentro de ellas, así que escribir «Fotos» no llevaba a «Fotos».
     - Salen las primeras, en el grupo «Carpetas compartidas», al buscar en todas. Dentro de
       una carpeta o con una elegida, no.
     - Son las que el usuario ya ve en Inicio: no se pide nada nuevo al servidor. Se ven
       aunque falle la búsqueda en alguna y no se repiten como resultado de su disco.
146. **La contraseña propia se cambia en «Mi cuenta»** (complementa §121): la ficha de uno
     mismo ofrecía «Restablecer contraseña», que es para las de otros. Ahora enlaza a «Mi
     cuenta».
147. **«Nuevo usuario» no se cierra sin avisar** (complementa §118 y §139): con algo escrito,
     cerrar pregunta «¿Cerrar sin guardar?». Encima de los permisos se explica qué dan
     Ninguno, Ver y Editar.
148. **Textos que se entienden solos** (corrige §44, §61, §91, §110, §124 y §134):
     - Orden: «Fecha: reciente a antiguo», «Fecha: antiguo a reciente», «Tamaño: mayor a
       menor» y «Tamaño: menor a mayor».
     - Menú flotante de móvil: «Subir archivos», «Subir carpeta» y «Crear carpeta». En
       escritorio ya cuelga de «Subir» y sigue con «Archivos» y «Carpeta».
     - Subidas: «Completada» y «Completada · subida como «…»», igual que en el historial.
     - Único administrador: «Es el único administrador. Nombra a otro antes de cambiarle el
       rol.»; el error del servidor añade «o eliminarlo». El código 409 no cambia.
     - Se quitan las frases que repetían lo que ya se ve en la carpeta vacía, la papelera
       vacía y el login bloqueado.
149. **Menos cosas que no sirven en ese momento** (corrige §42, §81, §91, §102, §125 y §143):
     - Con selección, «Descargar carpeta» se oculta también en escritorio: eran dos
       «Descargar» y se confundían. Con su sitio, los textos de las acciones caben desde
       49,5rem de barra (antes, 52,5). Sigue en el menú contextual.
     - «Transferencias» solo sale en el menú a quien puede subir a alguna carpeta. Quien solo
       puede ver la tiene mientras conserve algo ahí o la página esté abierta. La dirección
       funciona igual: ocultarla no es un permiso.
     - «Sin permiso» usa la maquetación de los demás estados y ofrece «Ir a Inicio».
     - «Añadir un disco» pasa a «Cómo conectar otro disco»: la web no lo añade, lo explica.
     - Al mover, si se está en la carpeta de origen: «Ya está en esta carpeta: elige otra.»
150. **El aviso no tapa las últimas filas** (complementa §96 y §113): con «Deshacer» dura 10 s
     en la esquina de abajo, encima de las últimas filas del explorador, y ni bajando del todo
     se llegaba a ellas.
     - Mientras tape alguna, la lista se alarga por el final para poder subirlas. Ninguna fila
       se mueve al salir el aviso ni al irse: si se está abajo, el hueco espera a que se suba.
     - Con el teclado, la fila enfocada tampoco queda debajo. Una lista corta no se alarga.
     - En móvil no hace falta: los avisos salen arriba.
151. **Dos líneas de carpetas en ventanas bajas** (complementa §111): a 1024×768, ocho carpetas
     en tres líneas dejaban a la vista dos archivos.
     - En Cuadrícula, si la lista mide menos de 36rem de alto y hay más de dos líneas, se ven
       dos y el borde de la tercera; el resto se desplaza dentro, con la barra discreta de
       §122. Así se ven cuatro archivos.
     - Con «Ver las N carpetas» se despliegan todas, como antes. En Lista, en móvil y en
       carpetas sin archivos no cambia.
152. **Selección sin línea y lista sin barra en reposo** (corrige §74 y amplía §122; a petición):
     - La fila seleccionada pierde la línea de acento de la izquierda. Quedan el fondo y una
       marca que no depende del color: la casilla en los archivos y la Marca en lugar del
       icono en las carpetas. La carpeta recién creada se resalta un momento solo con el fondo.
     - Un fondo más intenso (acento al 20 %) se descartó: el tamaño y la fecha bajaban de
       4,5:1.
     - La barra de desplazamiento del explorador es la discreta del menú lateral: solo se ve
       con el ratón encima o el foco del teclado dentro, y al salir no mueve nada.
153. **La guía da la orden completa** (cambia §102; a petición): con solo la línea nueva había que
     recordar la orden de instalación, y olvidar un montaje o el volumen de `/data` deja sin
     carpetas o sin usuarios.
     - Pasa a «Cómo conectar otro disco o carpeta» y empieza diciendo cuándo no hace falta: lo que
       está dentro de algo ya montado se añade con «Añadir carpeta».
     - Con `docker run`, una consulta de solo lectura (`docker inspect --format`) escribe en la
       terminal la orden entera: nombre, reinicio, puertos, variables, montajes, lo nuevo y la
       imagen. Discodrilo solo conoce los nombres de los montajes; las rutas del host salen en la
       terminal del admin y no pasan por la API.
     - Debajo, un ejemplo con los nombres de lo montado y lo nuevo resaltado, para comprobar que no
       falta nada. Lo que no se sabe es «…» y no tiene «Copiar».
     - «Nombre del contenedor» (`discodrilo`) cambia todas las órdenes: a mano es fácil cambiarlo
       también en la imagen.
     - Vale en bash y en PowerShell (5.1 y 7), no en `cmd`. No copia opciones especiales (red
       propia, límites): la guía lo avisa. Compose sigue igual.
154. **La guía, en un solo pegado** (cambia §153; a petición): copiar la orden que salía en la
     terminal y volver a pegarla era un paso de más.
     - Una sola orden lee el contenedor, le cambia el nombre a `…-anterior`, lo para y crea el
       nuevo. Si no puede leerlo o ya hay un `…-anterior`, no toca nada; si no puede crear el nuevo,
       vuelve al de antes. Al final dice cómo ha ido.
     - La orden ya no se ve antes de ejecutarse: el ejemplo enseña cómo quedará el contenedor.
     - «Si algo falla», plegado, da las órdenes para volver al de antes a mano.
     - Con una ruta de Windows es para PowerShell y con una de Linux, para bash: la guía dice dónde
       pegarla. En PowerShell pone la salida en UTF-8, que si no estropea los acentos.
155. **La búsqueda dice cuándo le faltó tiempo** (complementa §93; el orden, en ADR 0024 §15):
     «No hay resultados» salía también sin haber acabado de mirar.
     - Con algo encontrado: «No dio tiempo a mirar todas las carpetas. Si falta algo, abre una
       carpeta más cercana y busca desde ahí.» «Afina la búsqueda» no ayudaba: escribir más
       no hace que mire más carpetas.
     - Sin nada: «“…” no ha aparecido todavía», con el mismo consejo y sin repetir el aviso.

## Precisiones (2026-12-30, prueba de uso diario)
156. **Los textos de Windows se leen** (cambia §6): «Canción» salía «Canci�n» y un CSV
     guardado como «Texto Unicode», ilegible.
     - UTF-16 si empieza por su BOM; si no, UTF-8 y, si no es válido, Windows-1252. Lo que es
       sobre todo UTF-8 con algún byte dañado sigue siendo UTF-8, con «�» en ese byte.
     - Lo decide la interfaz con los bytes que ya recibe; el archivo y la API no cambian. En
       MCP, el mismo criterio (ADR 0028 §18).
     - Otras codificaciones antiguas (cirílico, griego) no se distinguen de Windows-1252 y
       siguen viéndose mal.
157. **La selección dice de cuántos es**: en una carpeta de 10.000 archivos, Ctrl+A o la
     casilla de la cabecera marcaban los 500 cargados y parecía que estaban todos.
     - Con parte de la carpeta sin cargar: «500 de 10.000 seleccionados» (en móvil, «de
       10.000» bajo el número) y la casilla a medias, no marcada. Volver a pulsarla los quita.
     - Con un solo elemento no se dice: no se confunde con toda la carpeta.
     - La barra es más larga, así que sus etiquetas pasan antes a solo el icono (55rem).
     - Marcar toda la carpeta exigiría operar por tandas (el servidor admite 1000 elementos)
       y decidir qué pasa si una falla: queda para otra versión.
     - Los recuentos llevan separador de miles.
158. **Descargar avisa si no se puede**: el enlace lo sigue el navegador, y con el archivo ya
     borrado o la sesión caducada guardaba el error como `download.json` sin que la web
     dijera nada.
     - Antes de descargar un archivo suelto se pregunta con `HEAD` si sigue ahí. El ZIP ya lo
       comprueba al prepararse.
     - Si ya no está, lo dice un aviso y se actualiza la lista; sin sesión, lleva a iniciarla;
       sin permiso, sin conexión o con la carpeta no disponible, dice el motivo.
     - Con el visor abierto lo dice el propio visor: un aviso emergente quedaría detrás.
     - Si se borra entre la pregunta y la descarga, aún puede fallar como antes.
159. **Fotos dañadas y lentas**: una foto cortada se quedaba en blanco sin explicación, porque
     el navegador la da por buena.
     - Lo que falta queda transparente y un JPEG no tiene transparencia: se busca en la imagen
       reducida y en sus bordes. Si se ve una parte, se muestra con el aviso «Esta foto está
       dañada»; si no se ve nada, el aviso ocupa su sitio.
     - Solo se busca si al archivo le falta la marca de fin de los JPEG (sus dos últimos
       bytes) y empieza como uno: hay PNG con extensión `.jpg`. Mirarlo siempre retrasaba
       cada foto unos 150 ms. En un PNG cortado no se puede saber, y un
       JPEG progresivo cortado se ve entero pero borroso: no se avisa.
     - Si el navegador falsea lo leído del canvas por privacidad, no se dice nada.
     - «Cargando imagen…» sigue detrás hasta que está decodificada; antes se quitaba al
       terminar la descarga y una foto grande dejaba la pantalla vacía. Solo
       con más de 4 megapíxeles y sin retrasar lo que ya se ve.
160. **La web, comprimida**: la primera visita bajaba 913 KB.
     - La compilación del frontend deja junto a cada HTML, CSS, JavaScript y SVG su versión
       `.gz` y el binario embebe las dos. El servidor elige según `Accept-Encoding` y añade
       `Vary`; no comprime nada en marcha ni necesita dependencias.
     - Sin Brotli: los navegadores solo lo piden con HTTPS y lo normal aquí es HTTP.
     - Ni la API ni los archivos del usuario se comprimen.
161. **El menú lateral se expande, no se redibuja** (complementa §87): al desplegarlo, los
     iconos desaparecían y todo entraba desde la izquierda.
     - Al pasar el foco al botón de contraer, aún tapado, el navegador desplazaba la columna
       para enseñarlo. Ahora recibe el foco sin desplazar.
     - Mientras cambia de ancho, el contenido es el de desplegado y ya mide lo que medirá: la
       columna lo descubre o lo tapa, sin cortar nombres ni mover iconos.
     - Al contraer, los textos siguen hasta el final; entonces quedan solo los iconos y la
       campana sube encima del usuario.
     - Con movimiento reducido, el cambio sigue siendo inmediato.
162. **Una sola esquina, 8 px** (cambia los radios de §50, §93, §103 y §110): convivían
     2, 4, 8, 10, 12, 28 px y píldoras, sin regla que dijera cuál tocaba.
     - Botones, campos, etiquetas, filas, tarjetas, listas, menús, ventanas, avisos y el
       buscador usan `rounded-sm` (0,5rem; crece con la escala de escritorio). «Orden»,
       «Vista» y los filtros de la papelera dejan de ser píldoras.
     - Siguen redondos el usuario, los contadores, los interruptores, las barras de progreso y
       de espacio, el botón de subir y el cocodrilo de subidas.
     - Las casillas siguen en 4 px: con 8 serían un círculo y parecerían botones de opción.
     - El tema quita los demás radios de Tailwind y `radius.test.ts` falla si un componente
       usa otro o si aparece algo redondo fuera de esa lista.
