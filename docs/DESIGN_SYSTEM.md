# Sistema visual
Forest (solicitado para este paquete): fondo #101713, sidebar #19231D, superficie #1B2820, borde #2A382F, texto #E5EEE8, secundario #91A498, acento #4ADE80, activo #22C55E. Clean (selección anterior, alternativa disponible): fondo #F8FAF9, superficie #FFFFFF, borde #DCE7DF, texto #192C23, secundario #64796D, primario #168653, selección #E7F5ED.

Geist, fallback system-ui; Lucide; sidebar 240px, header 64px, filas 48px, espaciado 4/8px, radios 8–12px, transiciones 120–180ms con reduced motion. Tema automático por defecto en producción; selector claro/oscuro. Logo SVG provisional. Contraste y accesibilidad deben verificarse. Estados no dependen solo del color; foco visible, teclado, etiquetas accesibles. Evitar blur y animaciones pesadas. Virtualizar listados grandes.

## Tokens implementados

Definidos en `frontend/src/styles/index.css` (ADR 0006: Forest oscuro y Clean claro,
aplicados según `prefers-color-scheme`). Los marcados con * son derivados: no
figuran arriba y se ajustarán al verificar el contraste en la fase 5.

| Token | Claro (Clean) | Oscuro (Forest) |
|---|---|---|
| `bg` | #F8FAF9 | #101713 |
| `sidebar` | #EEF4EF * | #19231D |
| `surface` | #FFFFFF | #1B2820 |
| `line` | #DCE7DF | #2A382F |
| `fg` | #192C23 | #E5EEE8 |
| `muted` | #64796D | #91A498 |
| `accent` | #168653 | #4ADE80 |
| `accent-strong` | #11643E * | #22C55E |
| `selection` | #E7F5ED | #1F3527 * |
| `on-accent` | #FFFFFF * | #10271B * |
| `danger` | #B42318 * | #F87171 * |
| `danger-soft` | #FDECEA * | #3A1D1D * |
| `warning` | #8A5A00 * | #FBBF24 * |
| `warning-soft` | #FDF3DC * | #362B12 * |

Pendiente de decidir: si además del tema automático habrá un selector manual
claro/oscuro (este documento lo menciona; §6 solo exige seguir al sistema).
