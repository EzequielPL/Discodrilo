# Sistema visual
Forest (solicitado para este paquete): fondo #101713, sidebar #19231D, superficie #1B2820, borde #2A382F, texto #E5EEE8, secundario #91A498, acento #5FC490, activo #4CAF7D (antes #4ADE80 y #22C55E, ADR 0027 §78). Clean (selección anterior, es el tema claro): fondo #F8FAF9, superficie #FFFFFF, borde #DCE7DF, texto #192C23, secundario #64796D, primario #168653, selección #E7F5ED.

Geist, fallback system-ui; Lucide (tipos de archivo, Material Icons Sharp, §90); sidebar 240px (contraído 64px), header 64px, filas 48px (a escala 1; en escritorio crecen con la escala, ver Tipografía), espaciado 4/8px, esquinas de 8px (una sola medida, §162), transiciones 120–180ms con reduced motion. El tema sigue al sistema, sin selector manual. Logo SVG completo (símbolo y nombre en un solo dibujo) y símbolo suelto. Contraste y accesibilidad deben verificarse. Estados no dependen solo del color; foco visible, teclado, etiquetas accesibles. Evitar blur y animaciones pesadas. Virtualizar listados grandes.

## Tokens implementados

Definidos en `frontend/src/styles/index.css` (ADR 0006: Forest oscuro y Clean claro,
aplicados según `prefers-color-scheme`). Los marcados con * son derivados: no
figuran arriba. Los marcados con † se ajustaron en la fase 5 para cumplir AA; los
marcados con ‡, en el repaso visual de 2026-12-20 (ADR 0027 §78), menos saturados.

| Token | Claro (Clean) | Oscuro (Forest) |
|---|---|---|
| `bg` | #F8FAF9 | #101713 |
| `sidebar` | #EEF4EF * | #19231D |
| `surface` | #FFFFFF | #1B2820 |
| `line` | #DCE7DF | #2A382F |
| `control` | #829388 * | #62766A * |
| `fg` | #192C23 | #E5EEE8 |
| `muted` | #56695D † (antes #64796D) | #91A498 |
| `accent` | #11774A † (antes #168653) | #5FC490 ‡ (antes #4ADE80) |
| `accent-strong` | #0D5C39 † (antes #11643E) | #4CAF7D ‡ (antes #22C55E) |
| `selection` | #E7F5ED | #1F3527 * |
| `on-accent` | #FFFFFF * | #10271B * |
| `danger` | #B42318 * | #EF8B80 * ‡ (antes #F87171) |
| `danger-soft` | #FDECEA * | #3A1D1D * |
| `warning` | #8A5A00 * | #E2B45A * ‡ (antes #FBBF24) |
| `warning-soft` | #FDF3DC * | #362B12 * |

`line` es solo para separadores y bordes decorativos; los campos de formulario
(input, select, búsqueda) usan `control`, que llega a 3:1 frente al fondo (WCAG 1.4.11).

### Contraste verificado (fase 5, ADR 0027 §10)

Ratios WCAG 2.x de cada par texto/fondo que usa la interfaz. Mínimo: 4.5:1 para
texto normal; 3:1 para componentes (bordes de campo, anillo de foco, barras).

| Par | Claro antes | Claro ahora | Oscuro |
|---|---|---|---|
| `fg` / `bg`, `surface`, `sidebar`, `selection` | 13.10–14.73 | igual | 11.10–15.36 |
| `fg` / `danger-soft`, `warning-soft` (avisos) | 12.88–13.35 | igual | 11.73–12.91 |
| `muted` / `bg` | 4.45 ✗ | 5.60 | 6.90 |
| `muted` / `surface` | 4.67 | 5.88 | 5.81 |
| `muted` / `sidebar` | 4.18 ✗ | 5.27 | 6.13 |
| `muted` / `selection` | 4.15 ✗ | 5.23 | 4.99 |
| `accent` (texto, foco) / `bg` | 4.38 ✗ | 5.33 | 8.48 |
| `accent` / `surface` | 4.60 | 5.58 | 7.14 |
| `accent` / `sidebar` | 4.12 ✗ | 5.00 | 7.53 |
| `accent` / `selection` (enlace activo) | 4.09 ✗ | 4.97 | 6.13 |
| `on-accent` / `accent` (botón primario, señal de casilla) | 4.60 | 5.58 | 7.37 |
| `on-accent` / `accent-strong` (hover) | 7.20 | 8.06 | 5.82 |
| `danger` / `surface`, `bg`, `danger-soft` | 5.75–6.57 | igual | 6.32–7.52 |
| `warning` / `surface`, `bg`, `warning-soft` | 5.37–5.93 | igual | 7.22–9.45 |
| `control` / `surface`, `bg` (borde de campo y de casilla) | 1.27 / 1.21 con `line` ✗ | 3.24 / 3.09 | 3.15 / 3.74 |
| `accent` / `line` (barra de progreso) | 3.62 | 4.40 | 5.74 |

Además: foco visible con `:focus-visible` (contorno `accent`) en todo control, hacia
dentro (`-outline-offset-2`) donde un contenedor lo recortaría (ADR 0027 §133), y con margen
hasta el borde de la ventana y la barra móvil (`scroll-margin-block` en `index.css`, §140);
diálogos sobre `<dialog>` nativo (foco atrapado, Escape, foco devuelto al cerrar);
`prefers-reduced-motion: reduce` anula animaciones y transiciones; los botones de
icono llevan `aria-label`. Las E2E pasan axe en ambos temas sin infracciones
`serious` ni `critical`.

## Tipografía

Geist y Geist Mono servidas desde el propio binario (`@fontsource-variable/geist`
y `@fontsource-variable/geist-mono`, OFL): `--font-sans` para la interfaz y
`--font-mono` para `code`, `pre` (texto del visor) y los tokens MCP.

### Escala por breakpoint (ADR 0027 §50)

| Ancho de ventana | `font-size` de `html` | 1rem | Texto base (`text-sm`/`text-base`) | Fila | Sidebar / header |
|---|---|---|---|---|---|
| < 1024 px (móvil y tablet) | 100 % | 16 px | 14 / 16 px | 48 px (60 en móvil compacto) | 240 / 64 px |
| 1024–1535 px | 112,5 % | 18 px | 15,75 / 18 px | 54 px | 270 / 72 px |
| ≥ 1536 px | 125 % | 20 px | 17,5 / 20 px | 60 px | 300 / 80 px |

Equivale a un zoom del navegador del 112,5 % o 125 % sin cambiar los cortes
responsive. Regla: **toda medida nueva en rem** (clases de Tailwind o tokens
`@theme`), salvo bordes y contornos de foco; lo que se calcule en JS usa
`useRemPx()` (`lib/rootScale.ts`), nunca px fijos. Si se cambian los cortes de
`index.css`, cambiar también `SCALE_QUERIES` en `rootScale.ts`.

Selector manual claro/oscuro: fuera de alcance (ADR 0027); el tema sigue al
sistema, como exige §6.

## Disposición (ADR 0027, precisiones de 2026-12-10)

- Ancho del contenido: `max-w-7xl` en todas las páginas (§59; antes, solo el
  explorador y el Inicio, §51, y `max-w-4xl` en el resto); los formularios
  limitan su ancho dentro, alineados a la izquierda.
- Un solo botón primario por barra («Subir» en el explorador); las acciones sobre
  la selección solo aparecen cuando hay selección. En la ficha de usuario, «Mi
  cuenta» y el visor, uno por página (§121).
- Avisos (toasts): arriba en móvil (`top-20`), abajo a la derecha desde `sm`
  (por encima del panel de subidas, §91, y de la barra de permisos sin guardar, que
  publica su alto como `--save-bar-space`, §112). Aspecto en §96, al final.
- Áreas táctiles de 44 px en móvil (migas, barra de selección, menús, casillas,
  que ocupan toda su celda; las carpetas no tienen, §103). Sin colores nuevos: se usan los tokens de arriba.

## Precisiones (2026-12-11)

- **Login y bienvenida** (ADR 0027 §28): pantalla dividida desde `lg`; el panel
  derecho usa `selection` y la ilustración SVG en línea solo tokens (`surface`,
  `sidebar`, `line`, `control`, `accent`, `on-accent`, `selection`), así que se
  adapta sola a claro y oscuro. Esquinas del sistema (§162).
- **Estados vacíos y de error** (`EmptyState`/`ErrorState`, ADR 0027 §29–30): icono
  `accent` sobre `selection` (no texto: 4.97 claro / 6.13 oscuro ≥ 3:1) o `danger`
  sobre `danger-soft` (5.53–6.58); título `fg` y texto `muted` sobre `surface`
  (ver tabla). Cuadro de 48 px en móvil y 64 px desde `sm`, con la esquina del sistema.
- **Aviso informativo** (`Alert tone="info"`): `fg` sobre `selection` (13.10 / 11.10),
  icono `accent` sobre `selection`, sin borde (ADR 0027 §86). Cada tono lleva icono
  propio, así que el estado no depende del color.
- **Papelera**: el borrado definitivo es un botón de icono `muted` (5.88 / 5.81 sobre
  `surface`) que pasa a `danger` sobre `danger-soft` al pasar el ratón.
- **Visor** (ADR 0027 §32–36; páginas continuas en §63, ver bloque 10): «Ajustar líneas» es un interruptor; apagado, pista con
  borde y botón `control` sobre `surface` (3.24 / 3.15); encendido, pista `accent` y
  botón `on-accent` (5.58 / 7.37). El campo «Página» usa el borde `control` de los
  formularios. Botones de la barra del PDF de 44 px en móvil y 40 px desde `sm`.

## Precisiones (2026-12-11, detalles)

- **Tamaños táctiles** (ADR 0027 §37): `Button` mide 44 px de alto en móvil y 40 px
  desde `sm`; los botones de icono siguen la misma regla (44 px en móvil, su tamaño
  anterior desde `sm`). Las entradas del menú principal, 44 px en la franja móvil y
  40 px desde `md`. Para un control de 44 px también en escritorio (login), usar
  `h-11`, no otro `min-h-*`, que chocaría con `sm:min-h-10`.
- **Insignias** (`Badge`, ADR 0027 §38): fondo suave por tono, borde decorativo, en una
  sola línea (si no caben junto al nombre, bajan enteras) e icono opcional (`icon`, Lucide,
  `aria-hidden`). Neutro: `muted` sobre `surface`
  (5.88 / 5.81); acento: `accent` sobre `selection` (4.97 / 6.13); aviso: `warning`
  sobre `warning-soft` (≥ 5.37 / ≥ 7.22). Permiso: «Solo ver» neutro con ojo, «Edición»
  acento con lápiz, «Solo lectura» con candado (aviso si el permiso es `editar`);
  el texto completo, en `title` y `sr-only` (ADR 0027 §77).
- **Degradado de la franja móvil** (ADR 0027 §43): retirado en el bloque 10
  (§64): la franja móvil ya no se desplaza.

## Precisiones (2026-12-12, bloque 7)

- **Botones** (ADR 0027 §45; pesos revisados en §76, ver más abajo): todos en `font-semibold`; `secondary` con fondo
  `sidebar` y borde `line` (`fg` sobre `sidebar`: 13.10–14.73 / ≥ 11).
- **Carpeta vacía con `editar`** (§44): zona de soltar `border-2 border-dashed
  border-line rounded-sm` que llega al pie de la ventana en escritorio; ilustración
  SVG solo con tokens (`selection`, `surface`, `sidebar`, `line`, `control`,
  `accent`), `aria-hidden`; enlace «Subir ▾» `accent` subrayado (5.33 / 8.48 sobre
  `bg`). En móvil, sin borde.
- **Barra superior** (§93 y §115): solo en móvil, con la marca, la lupa, Notificaciones
  (admin) y el usuario.
- **Buscador** (§93): lupa `ghost` (44 px en móvil, 2,5rem en escritorio) que
  abre un `<dialog>` flotante de hasta `max-w-2xl`: `bg-surface/95` con desenfoque,
  `rounded-sm`, `shadow-2xl` y sin borde ni separadores. Lupa en `accent`;
  recientes con `History` en `muted` y filas redondeadas `hover:bg-selection`. El campo
  no lleva contorno de foco (es el único de la barra y se ve el cursor); lo demás, sí.
  En todas las carpetas, cada grupo lleva su nombre en `text-sm font-semibold` y, si
  hay más, «Ver los N de…» en `accent`.
- **Panel de subidas** (§48): tono por estado con icono propio: subiendo (`muted`,
  barra `accent`), reintentando (`warning`, barra `warning`: ≥ 4.6 / ≥ 8 sobre
  `line`), error (`danger`), completada (`accent`). «Reintentar» es un botón con
  texto `accent` sobre `selection` (4.97 / 6.13) que pasa a `on-accent` sobre
  `accent` al pasar el ratón.
- **Resaltado de búsqueda** (§49): `<mark>` con `bg-accent/30` y texto `fg`.

## Precisiones (2026-12-12, Inicio y escala)

- **Escala de escritorio** (ADR 0027 §50): ver «Escala por breakpoint» en
  Tipografía. Tokens de medida en rem: `sidebar` 15rem, `header` 4rem, `row` 3rem,
  esquina `sm` 0.5rem, la única (§162).
- **Patrón del Inicio** (§51; franja y cuadrado en `accent` retirados en §73 y §75, ver más abajo): franja de bienvenida (`surface`, borde `line`,
  `rounded-sm`, `p-4 sm:p-6`) con `FolderIllustration` (`aria-hidden`, oculta por
  debajo de `sm`), `h1` «Hola, <usuario>» `text-2xl` en negrita y cifras en
  `<dl>` (cifra `text-2xl font-semibold tabular-nums` encima, etiqueta `text-sm
  muted` debajo; `flex-wrap`, así que en móvil saltan de línea). Debajo, mosaico
  `grid-cols-1 sm:grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-4`
  alineado a la izquierda; tarjeta `surface`/`line` con borde `accent` al pasar o
  con foco dentro y el enlace del nombre cubriendo toda la tarjeta. Cuadrado de
  icono `size-12 rounded-sm`: `accent` sobre `selection` (4.97 / 6.13) si se puede
  escribir, `muted` sobre `sidebar` (AA, fase 5) si solo ver o montaje `ro`
  (decorativo en ambos casos: el permiso lo dice la insignia).

## Precisiones (2026-12-13, bloque 8)

- **Ayuda en el Inicio** (ADR 0027 §52): el ejemplo de montaje va en un bloque
  `bg-sidebar` con borde `line`, `rounded-sm` y texto `fg` en Geist Mono (`fg` sobre
  `sidebar`: 13.10–14.73 / ≥ 11); la línea «¿Más carpetas?» del admin es texto
  `text-sm text-muted` sobre `bg` (5.60 / 6.90), no un aviso. Desde la 1.2.0 el Inicio
  vacío ofrece «Añadir carpeta» en lugar del ejemplo (ADR 0027 §99).
- **Aviso de carpetas sin acceso** (§53): `Alert tone="info"` (ver «Aviso
  informativo»).
- **Regiones vivas en columnas con `gap`**: si están vacías casi siempre, se sacan
  del flujo con `empty:absolute` (no `hidden`, que las quitaría del árbol de
  accesibilidad), para no sumar un hueco (§55).

## Precisiones (2026-12-13, bloque 9)

- **Bienvenida y login** (ADR 0027 §56): desde `lg`, columna `py-6`, formulario
  `py-4` y `max-w-md`, campos a `mt-6`; caben sin scroll a 1280×720 y 1366×768.
- **Listas en móvil** (§57; la acción, en un menú «⋯» desde §117): una tabla que no cabe a 390 px se sustituye por
  una lista de filas apiladas (`ul` con `aria-label`, fondo `surface`, borde
  `line`, `divide-y`): enlace `accent` (5.58 / 7.14), línea secundaria `text-sm
  muted` (5.88 / 5.81) y la acción a la derecha con 44 px. Se renderiza una u
  otra según `useCompactLayout`, nunca ambas.
- **Panel de subidas** (§58): abajo a la derecha del contenido desde `sm`
  (`right-4 bottom-4`, `w-[26rem]`, `max-h-[45dvh]`). Sin colores nuevos. El
  hueco que reservaba en la lista o la página se retiró en §91 (ver más abajo).
- **Contenedor** (§59): `mx-auto w-full max-w-7xl` y el relleno de `main` en
  todas las páginas. Anchos de lectura dentro: `max-w-sm` (contraseñas),
  `max-w-2xl` (datos y alta de usuario), `max-w-3xl` (matriz de permisos).
- **Inicio sin carpetas** (§60; sustituido por §75, ver más abajo): `h1` «Hola, <usuario>» `text-2xl font-bold` sin
  franja, y el `EmptyState` (icono `accent` sobre `selection`: 4.97 / 6.13).
  `FolderIllustration upload={false}` quita la flecha de subir (trazo `accent`)
  cuando no se puede escribir en ningún share.
- **Barra del explorador** (§62): desde `sm`, «Subir» (`primary`), «Nueva
  carpeta» (`secondary`, `FolderPlus`) y «Descargar carpeta» (`secondary`); el
  menú «Subir» con Archivos y Carpeta; con selección, «Nueva carpeta» y «Descargar
  carpeta» se ocultan (§149).
  Con selección la barra ocupa siempre una línea y mide lo mismo que sin ella
  (§81): si no cabe, las etiquetas pasan a `sr-only` por el ancho del contenedor
  (`@max-[49.5rem]`) y queda el icono con `title`. En móvil, «Crear carpeta» sigue en el botón flotante
  y la descarga dice «Descargar todo», oculta con selección (§143 y §148).

## Precisiones (2026-12-14, bloque 10)

- **Visor PDF continuo** (ADR 0027 §63): páginas una debajo de otra en el
  contenedor del visor (`bg-bg`, `p-4`, `gap-3`), centradas. Página pintada:
  fondo blanco (el del papel, no un token) con `shadow`; mientras se pinta o
  fuera del entorno visible, hueco del mismo tamaño `bg-surface` con `ring-1
  ring-line` y «Cargando página n…» en `text-sm text-muted` (5.88 / 5.81). Solo
  las visibles ± 1 tienen canvas. La barra del PDF no cambia (§32–36).
- **Franja móvil de iconos** (§64; sustituida por la barra al pie, §114, ver más abajo): por debajo de `md`, una fila `justify-around`
  sobre `sidebar` con borde inferior `line`; iconos Lucide `size-5` en `fg`
  (≥ 13 / ≥ 11 sobre `sidebar`), áreas `min-h-11 min-w-11` (44 px). Activo:
  píldora `bg-selection` con icono y texto `accent` (4.97 / 6.13), con el nombre
  visible; los demás, nombre solo para lectores de pantalla. El contador de
  Transferencias (`on-accent` sobre `accent`: 5.58 / 7.37) va en la esquina
  superior derecha del icono. Sin degradado ni desplazamiento: cabe a 360 px.
- **Cerrar sesión en móvil** (§64; desde §115, en el menú del usuario): `Button` `secondary` de icono (`LogOut`
  `size-5`), `size-11` (44 × 44 px), `aria-label` y `title`; en escritorio, en el
  menú del usuario (§89).

## Precisiones (2026-12-14, zoom del visor)

- **Controles de zoom** (ADR 0027 §65–66): la misma barra en PDF e imagen
  (`border-b border-line`, botones de 44 px en móvil y 40 px desde `sm`):
  Reducir (`ZoomOut`), campo del porcentaje (como el de página: `border-control`
  sobre `surface`, `h-11 w-11` en móvil, `h-8 w-12` desde `sm`, `tabular-nums`)
  seguido de «%», Ampliar (`ZoomIn`) y el ajuste: «Ajustar al ancho»
  (`MoveHorizontal`) en el PDF y «Ajustar a la ventana» (`Maximize`) en la
  imagen, pulsado (`selection` + `accent`) mientras está ajustado. Sin zoom
  posible (SVG sin tamaño), todo `opacity-40` deshabilitado.
- **Imagen ampliada**: cursor `grab` (`grabbing` al arrastrar) solo si no cabe.

## Precisiones (2026-12-20, repaso visual de Inicio y el explorador)

- **Acento** (ADR 0027 §73): solo en la acción principal, el elemento activo del
  menú, la selección y las insignias. Iconos de carpeta en `muted` (explorador,
  Papelera, «Mover» y cuadrado de las tarjetas del Inicio, `muted` sobre `sidebar`).
- **Tipos de archivo** (§90): `FileIcon`, Material Icons Sharp rellenos en `muted`,
  `size-5` en las filas y `size-4` en menús y selectores; decorativos, el tipo va en
  texto. Carpeta, imagen, vídeo, audio, PDF, texto, hoja, código, comprimido, enlace,
  enlace no disponible y genérico.
- **Fila seleccionada** (§74 y §152; las carpetas, en §103): `bg-selection` y la casilla marcada o,
  en las carpetas, la Marca en lugar del icono; sin línea a la izquierda. Paso del ratón
  `hover:bg-fg/4`, neutro y distinto de la selección.
- **Inicio** (§75; con discos y carpetas desde §100): `h1` `text-2xl font-semibold` y debajo
  el mosaico (o el estado vacío). Sin franja, cifras ni ilustración.
- **Menú lateral** (§87): todo el alto de la ventana en escritorio, con la marca en
  una zona de alto `header` sin línea inferior. Botón de contraer dentro de la columna, arriba a la derecha: `ghost` de
  40 px con `PanelLeftClose`. Contraído (`w-rail`, 64 px): símbolo de 32 px, que lo
  despliega (zona de 44 px, `hover:bg-selection`), y los iconos en el mismo sitio;
  una línea `line` en lugar de los títulos «Discos» y «Carpetas» (§101).
- **Discos y carpetas del menú** (§122): filas de 36 px separadas 2 px (las secciones, 40 y
  4 px). Título de 32 px con el recuento en `font-normal`; si hay de los dos es un botón con
  `ChevronDown` a la derecha, girado −90° al plegar, y `hover:text-fg`. Barra de
  desplazamiento `scrollbar-quiet`: 4 px, redondeada, `control`, solo con el ratón encima
  o el foco dentro; con `scrollbar-in-gutter` ocupa el margen de la columna.
- **Carpetas en ventanas bajas** (§151): con la lista por debajo de 36rem de alto,
  `max-h-40` (dos líneas y el borde de la tercera) y `scrollbar-quiet`.
- **Hueco para los avisos** (§150): al final del listado, del alto que tapa la pila.
- **Ficha de usuario** (§123): «‹ Usuarios» en `text-sm text-muted`, acento al pasar el
  ratón; debajo, la inicial en un círculo de 44 px (`selection`, `accent`,
  `font-semibold`), el `h1` y «Creado: …» en `text-sm text-muted`.
- **Logotipo** (§88 y §97): `Brand`, SVG en línea de 32 px de alto con el nombre en `fg`;
  `BrandSymbol` (`logo.svg`), solo el símbolo: el cocodrilo de las subidas (§95), de
  frente y asomando del agua, sobre un cuadrado de radio 20/80. Colores propios, iguales
  en ambos temas. `Brand` y `logo.svg` llevan el mismo dibujo: se cambian a la vez.
  `favicon.svg` es la versión para 16 px: sin agua y con los ojos más grandes.
- **Usuario** (§89): pie del menú lateral, separado por una línea `line`; botón de
  48 px con la inicial en un círculo de 32 px (`surface`, borde `control`, `fg` en
  `font-semibold`), nombre `text-sm font-medium`, rol `text-xs text-muted` y
  `ChevronsUpDown` `muted`. Contraído, solo el círculo, centrado bajo el símbolo.
  Menú con el panel y las opciones del menú contextual (§80).
- **Panel de subidas** (§91): flota sobre el contenido, que no reserva sitio ni se
  mueve; en móvil, pegado abajo con `max-h-[60dvh]`. Su alto se publica en `html`
  como `--upload-panel-space` (px) solo para lo que también flota: avisos, botón
  «Subir» y barra de selección de móvil. Botones de ocultar y cerrar.
- **Cocodrilo de subidas** (§95): `UploadCroc`, botón redondo `size-13` (52 px a
  escala 1) en `right-4 bottom-4` con `shadow-lg`. Fondo `surface`, anillo `accent`
  sobre `line` y flecha `accent`; colores propios solo para el dibujo (`--croc-*` en
  `index.css`). Al terminar, círculo `accent` con ✓ `surface`. Se anima con
  `transform` y `opacity`, salvo el anillo (`stroke-dashoffset`, 220 ms).
- **Transferencias** (§91): listas `surface` con borde `line`, `rounded-sm` y
  `divide-y`. Resultado con icono y texto, no solo color: «Completada» (`accent`,
  `CircleCheck`), «Cancelada» (`muted`, `CircleX`), «Sin terminar» (`warning`,
  `TriangleAlert`).
- **Filtro en fila** (§92, Papelera): opciones `rounded-full`, `surface` con borde
  `line` y texto en peso medio, con el recuento en `muted`; la elegida, `accent` con
  `on-accent`. 44 px de alto en móvil y 36 px desde `sm`. Nombres de más de 160 px
  cortados, enteros en el `title`. Las que no caben, tras «+N más» (borde
  discontinuo `control`, texto `accent`).
- **Pesos** (§76): `h1` de página en `font-semibold`; botones `primary` y `danger`
  en `font-semibold`, `secondary` y `ghost` en `font-medium`. Etiqueta «Carpetas»
  del menú en tipo oración: `text-xs font-medium text-muted`, sin `uppercase` ni
  `tracking-wide`.
- **Tema oscuro** (§78): `accent` #5FC490, `accent-strong` #4CAF7D, `danger`
  #EF8B80, `warning` #E2B45A (ratios en «Contraste verificado»). Borde de las
  insignias `accent` y `warning` al 30 %.
- **Movimiento** (§79): salvo el ancho del menú lateral (150 ms, §87; su contenido no se recoloca, §161), solo se
  animan `transform` y `opacity` (barra de progreso
  con `scaleX`, botón flotante con `translate`); los botones bajan 1 px al
  pulsarlos. `::selection` con el acento al 30 % y `scrollbar-color` con `control` (en el menú lateral, §122, y en el explorador, §152, `scrollbar-quiet`).
- **Menú contextual** (§80): panel `surface`, borde `line`, `rounded-sm`, `p-1` y
  `shadow-lg`; opciones de 36 px (`min-h-9`, solo puntero) con icono `muted`,
  texto `fg` y atajo a la derecha en `kbd` monoespaciada `muted`; grupos
  separados por una línea `line`; Eliminar en `danger` con fondo `danger-soft` y
  anillo de foco `danger`. Entrada de 150 ms (opacidad y escala desde el puntero).
  Encima, en `text-xs` `muted`, a qué afecta cuando no es una fila (§94): el nombre de
  la carpeta, recortado (`max-w-80`), o «N elementos seleccionados».

## Precisiones (2026-12-24, avisos y Notificaciones)

- **Avisos (toasts)** (ADR 0027 §96; con acción, §113): `surface`, borde `line`, `rounded-sm`, `shadow-lg`,
  22rem de ancho desde `sm`. Icono de tono (`accent` o `danger`), texto `fg` y, abajo, una
  barra de 4 px del mismo color sobre `line` que se vacía con `scaleX`. Nunca una franja
  de color a un lado. Entran y salen en 200 ms (`translate` y `opacity`).
- **Panel de Notificaciones** (se abre desde el pie del menú, §115): `surface`, borde `line`, `rounded-sm`, `shadow-lg`, 22rem, a
  8 px del menú lateral; en móvil, bajo la cabecera a todo el ancho. Contador como el de
  Transferencias (`on-accent` sobre `accent`).
- **Interruptor** de Ajustes: el mismo que «Ajustar líneas» del visor.
- **Órdenes para copiar**: `textarea` de solo lectura en Geist Mono `text-xs`, borde
  `control` sobre `bg`, que crece hasta mostrar la orden entera, con «Copiar» al lado.

## Precisiones (2026-12-26, discos y vistas)

Sin colores nuevos: se usan los tokens de arriba.

- **Icono de disco** (ADR 0027 §101): `HardDrive` de Lucide en `muted`, `size-5` en menú y
  listas y `size-4` en los selectores (`ShareIcon`). La carpeta usa siempre el
  relleno de `FileIcon`, también en el menú (`size-4`) y en Inicio (`size-6`) (§137). En el
  menú, `accent` si es la abierta.
- **Tarjeta de disco** (§100): `surface`, borde `line`, `rounded-sm`, desde 21rem de ancho.
  `HardDrive` de 56 px con trazo 1.25 a la izquierda; nombre `font-semibold` e insignia en
  una línea; barra de 16 px (`rounded-sm`, `accent` sobre `line`); cifras `text-sm
  text-muted`. Casi lleno: barra y texto en `danger`. La barra es decorativa: lo dicen las
  cifras.
- **Tarjeta de carpeta del explorador** (§103): 64 px de alto y al menos 11rem de ancho,
  separadas 12 px; nombre `text-sm font-medium` en una línea (en móvil, hasta
  dos, §130), entero en el `title`, y fecha `text-xs text-muted`. Seleccionada: borde `accent` sobre `selection`.
- **Marca de selección** (§103): círculo `accent` de 20 px con ✓ `surface`, en el sitio del
  icono de la carpeta. A los lectores de pantalla se lo dice `aria-selected`.
- **Control «Vista»** (§103): 44 px de alto, `rounded-sm`, con dos opciones unidas, `surface` con borde
  `line`; la activa, `selection` con texto `accent` y un ✓. Solo si hay subcarpetas (§131).

## Precisiones (2026-12-27, pulido)

Sin colores nuevos.

- **Poco espacio** (ADR 0027 §104): en la tarjeta de carpeta, «Poco espacio: N libres» en
  `danger` y `font-semibold`; en «Discos» de Ajustes, barra y «Casi lleno» en `danger`.
- **Tabla de archivos** (§107): 41rem de ancho mínimo; en una caja más estrecha, 29rem y
  sin «Tipo». Si hay carpetas, borde inferior `line` con `rounded-sm` pegado al fondo de la
  vista mientras queden filas por debajo.
- **Tabla de carpetas**, en Lista (§109): el mismo marco, filas y borde inferior; solo
  «Nombre» y «Modificado» (10rem, como en la de archivos), sin casillas.
- **Papelera** (§106): `FileIcon` según el tipo de archivo, como en el explorador.

## Precisiones (2026-12-28, propuestas de uso)

Sin colores nuevos.

- **Barra de secciones en móvil** (ADR 0027 §114): al pie, `surface` con borde superior
  `line` y 3,75rem de alto, que publica `--nav-space` (0 en escritorio) para lo que flota.
  Icono `size-5` y nombre debajo a 0,6875rem. Activo: icono sobre `selection`, texto
  `accent` y `font-semibold`. Contador `on-accent` sobre `accent` en la esquina del icono.
- **Botón de orden** (§110): 44 px de alto como «Vista», a su izquierda; por debajo de 52rem de
  barra, solo el icono. Menú como el contextual (§80), con ✓ en la opción activa.
- **Barra de cambios sin guardar** (§112): `sticky` al pie de la página, `surface`, borde
  `line`, `rounded-sm` y `shadow-lg`, con `TriangleAlert` en `warning`. La fila cambiada
  lleva fondo `warning-soft` y «Antes: …» en `text-xs font-medium text-warning`.
- **Aviso con acción** (§113): el botón va debajo del texto, en `accent`; 44 px en móvil.
- **Campo de búsqueda de Inicio** (§115): es un botón con aspecto de campo: 44 px, hasta
  30rem, `surface` con borde `control`, texto `muted` y el atajo a la derecha.
- **Conflicto** (§116): los dos archivos en un `<dl>` y tres opciones a todo el ancho, cada
  una con su título y su efecto en `muted`; la de reemplazar, en `danger`.
- **Usuarios** (§117): carpetas en `text-sm`, y «⋯» `ghost` al final de la fila.
- **Casillas y botones de opción** (§132): 1rem, `surface` con borde `control`; marcados o a
  medias, `accent` con la señal en `on-accent`. Desactivados, al 50 %. El estilo está en la capa
  `base` de `index.css`: no hace falta ninguna clase en el componente.
- **Campo de contraseña** (`PasswordField`, §135): como `TextField`, con un botón a la
  derecha de 44 px de ancho y todo el alto del campo (44 px en móvil): `Eye`/`EyeOff` en
  `muted`, `fg` al pasar el ratón, contorno de foco hacia dentro.
- **Ayuda y error de un campo** (§136): debajo, uno u otro. Ayuda en `text-xs text-muted`;
  error en `text-sm text-danger`, con el borde del campo en `danger`. Si el campo puede quedar
  fuera de la vista al enviar, el foco va al primero con error (§139).
- **Cursor** (§141 y §142): regla global en `index.css`, sin clases `cursor-*` en los
  componentes. Un control nuevo la recibe si es `button`, `select`, enlace o etiqueta de una
  casilla.

  | Cursor | Dónde |
  |---|---|
  | Mano (`pointer`) | Botones, enlaces, menús, desplegables, cabeceras que ordenan, casillas con su etiqueta, resultados del buscador, nombres de carpetas y archivos |
  | Flecha (`default`) | Textos, fondo de filas y tarjetas (seleccionan) |
  | Prohibido (`not-allowed`) | Lo desactivado (`:disabled`, `aria-disabled`) |
  | Agarrar (`grab`, `grabbing`) | Imagen ampliada que no cabe |

- **Nombre que abre** (§142): lleva `data-entry-name` y se subraya al pasar por encima, sin
  cambiar de color.
