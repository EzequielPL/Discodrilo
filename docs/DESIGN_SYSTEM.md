# Sistema visual
Forest (solicitado para este paquete): fondo #101713, sidebar #19231D, superficie #1B2820, borde #2A382F, texto #E5EEE8, secundario #91A498, acento #4ADE80, activo #22C55E. Clean (selección anterior, alternativa disponible): fondo #F8FAF9, superficie #FFFFFF, borde #DCE7DF, texto #192C23, secundario #64796D, primario #168653, selección #E7F5ED.

Geist, fallback system-ui; Lucide; sidebar 240px, header 64px, filas 48px (a escala 1; en escritorio crecen con la escala, ver Tipografía), espaciado 4/8px, radios 8–12px, transiciones 120–180ms con reduced motion. Tema automático por defecto en producción; selector claro/oscuro. Logo SVG provisional. Contraste y accesibilidad deben verificarse. Estados no dependen solo del color; foco visible, teclado, etiquetas accesibles. Evitar blur y animaciones pesadas. Virtualizar listados grandes.

## Tokens implementados

Definidos en `frontend/src/styles/index.css` (ADR 0006: Forest oscuro y Clean claro,
aplicados según `prefers-color-scheme`). Los marcados con * son derivados: no
figuran arriba. Los marcados con † se ajustaron en la fase 5 para cumplir AA.

| Token | Claro (Clean) | Oscuro (Forest) |
|---|---|---|
| `bg` | #F8FAF9 | #101713 |
| `sidebar` | #EEF4EF * | #19231D |
| `surface` | #FFFFFF | #1B2820 |
| `line` | #DCE7DF | #2A382F |
| `control` | #829388 * | #62766A * |
| `fg` | #192C23 | #E5EEE8 |
| `muted` | #56695D † (antes #64796D) | #91A498 |
| `accent` | #11774A † (antes #168653) | #4ADE80 |
| `accent-strong` | #0D5C39 † (antes #11643E) | #22C55E |
| `selection` | #E7F5ED | #1F3527 * |
| `on-accent` | #FFFFFF * | #10271B * |
| `danger` | #B42318 * | #F87171 * |
| `danger-soft` | #FDECEA * | #3A1D1D * |
| `warning` | #8A5A00 * | #FBBF24 * |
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
| `accent` (texto, foco) / `bg` | 4.38 ✗ | 5.33 | 10.44 |
| `accent` / `surface` | 4.60 | 5.58 | 8.79 |
| `accent` / `sidebar` | 4.12 ✗ | 5.00 | 9.27 |
| `accent` / `selection` (enlace activo) | 4.09 ✗ | 4.97 | 7.55 |
| `on-accent` / `accent` (botón primario) | 4.60 | 5.58 | 9.07 |
| `on-accent` / `accent-strong` (hover) | 7.20 | 8.06 | 6.94 |
| `danger` / `surface`, `bg`, `danger-soft` | 5.75–6.57 | igual | 5.53–6.58 |
| `warning` / `surface`, `bg`, `warning-soft` | 5.37–5.93 | igual | 8.32–10.90 |
| `control` / `surface`, `bg` (borde de campo) | 1.27 / 1.21 con `line` ✗ | 3.24 / 3.09 | 3.15 / 3.74 |
| `accent` / `line` (barra de progreso) | 3.62 | 4.40 | 7.07 |

Además: foco visible con `:focus-visible` (contorno `accent`) en todo control;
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

- Ancho del contenido: `max-w-7xl` en el explorador y el Inicio (§51) y
  `max-w-4xl` en el resto.
- Un solo botón primario por barra («Subir» en el explorador); las acciones sobre
  la selección solo aparecen cuando hay selección.
- Avisos (toasts): arriba en móvil (`top-20`), abajo a la derecha desde `sm`.
- Áreas táctiles de 44 px en móvil (migas, barra de selección, menús, casillas,
  que ocupan toda su celda). Sin colores nuevos: se usan los tokens de arriba.

## Precisiones (2026-12-11)

- **Login y bienvenida** (ADR 0027 §28): pantalla dividida desde `lg`; el panel
  derecho usa `selection` y la ilustración SVG en línea solo tokens (`surface`,
  `sidebar`, `line`, `control`, `accent`, `on-accent`, `selection`), así que se
  adapta sola a claro y oscuro. Radios del sistema (sin botones de píldora).
- **Estados vacíos y de error** (`EmptyState`/`ErrorState`, ADR 0027 §29–30): icono
  `accent` sobre `selection` (no texto: 4.97 claro / 7.55 oscuro ≥ 3:1) o `danger`
  sobre `danger-soft` (5.53–6.58); título `fg` y texto `muted` sobre `surface`
  (ver tabla). Círculo de 48 px en móvil y 64 px desde `sm`.
- **Aviso informativo** (`Alert tone="info"`): `fg` sobre `selection` (13.10 / 11.10),
  icono `accent` sobre `selection` y borde `accent` al 60 % (decorativo). Cada tono
  lleva icono propio, así que el estado no depende del color.
- **Papelera**: el borrado definitivo es un botón de icono `muted` (5.88 / 5.81 sobre
  `surface`) que pasa a `danger` sobre `danger-soft` al pasar el ratón.
- **Visor** (ADR 0027 §32–36): «Ajustar líneas» es un interruptor; apagado, pista con
  borde y botón `control` sobre `surface` (3.24 / 3.15); encendido, pista `accent` y
  botón `on-accent` (5.58 / 9.07). El campo «Página» usa el borde `control` de los
  formularios. Botones de la barra del PDF de 44 px en móvil y 40 px desde `sm`.

## Precisiones (2026-12-11, detalles)

- **Tamaños táctiles** (ADR 0027 §37): `Button` mide 44 px de alto en móvil y 40 px
  desde `sm`; los botones de icono siguen la misma regla (44 px en móvil, su tamaño
  anterior desde `sm`). Las entradas del menú principal, 44 px en la franja móvil y
  40 px desde `md`. Para un control de 44 px también en escritorio (login), usar
  `h-11`, no otro `min-h-*`, que chocaría con `sm:min-h-10`.
- **Insignias** (`Badge`, ADR 0027 §38): fondo suave por tono, borde decorativo e
  icono opcional (`icon`, Lucide, `aria-hidden`). Neutro: `muted` sobre `surface`
  (5.88 / 5.81); acento: `accent` sobre `selection` (4.97 / 7.55); aviso: `warning`
  sobre `warning-soft` (≥ 5.37 / ≥ 8.32). Permiso: «Ver» neutro con ojo, «Editar»
  acento con lápiz, «Editar (montaje de solo lectura)» aviso con candado.
- **Degradado de la franja móvil** (ADR 0027 §43): `from-sidebar` a transparente,
  40 px, en el borde con contenido oculto; decorativo y sin transición con
  movimiento reducido.

## Precisiones (2026-12-12, bloque 7)

- **Botones** (ADR 0027 §45): todos en `font-semibold`; `secondary` con fondo
  `sidebar` y borde `line` (`fg` sobre `sidebar`: 13.10–14.73 / ≥ 11).
- **Carpeta vacía con `editar`** (§44): zona de soltar `border-2 border-dashed
  border-line rounded-lg` que llega al pie de la ventana en escritorio; ilustración
  SVG solo con tokens (`selection`, `surface`, `sidebar`, `line`, `control`,
  `accent`), `aria-hidden`; enlace «Subir ▾» `accent` subrayado (5.33 / 10.44 sobre
  `bg`). En móvil, sin borde.
- **Barra superior** (§46): hueco central para el buscador del explorador (hasta
  `max-w-3xl`).
- **Panel de subidas** (§48): tono por estado con icono propio: subiendo (`muted`,
  barra `accent`), reintentando (`warning`, barra `warning`: ≥ 4.6 / ≥ 8 sobre
  `line`), error (`danger`), completado (`accent`). «Reintentar» es un botón con
  texto `accent` sobre `selection` (4.97 / 7.55) que pasa a `on-accent` sobre
  `accent` al pasar el ratón.
- **Resaltado de búsqueda** (§49): `<mark>` con `bg-accent/30` y texto `fg`.

## Precisiones (2026-12-12, Inicio y escala)

- **Escala de escritorio** (ADR 0027 §50): ver «Escala por breakpoint» en
  Tipografía. Tokens de medida en rem: `sidebar` 15rem, `header` 4rem, `row` 3rem,
  radios `sm`/`md`/`lg` 0.5/0.625/0.75rem.
- **Patrón del Inicio** (§51): franja de bienvenida (`surface`, borde `line`,
  `rounded-lg`, `p-4 sm:p-6`) con `FolderIllustration` (`aria-hidden`, oculta por
  debajo de `sm`), `h1` «Hola, <usuario>» `text-2xl` en negrita y cifras en
  `<dl>` (cifra `text-2xl font-semibold tabular-nums` encima, etiqueta `text-sm
  muted` debajo; `flex-wrap`, así que en móvil saltan de línea). Debajo, mosaico
  `grid-cols-1 sm:grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-4`
  alineado a la izquierda; tarjeta `surface`/`line` con borde `accent` al pasar o
  con foco dentro y el enlace del nombre cubriendo toda la tarjeta. Cuadrado de
  icono `size-12 rounded-md`: `accent` sobre `selection` (4.97 / 7.55) si se puede
  escribir, `muted` sobre `sidebar` (AA, fase 5) si solo ver o montaje `ro`
  (decorativo en ambos casos: el permiso lo dice la insignia).
