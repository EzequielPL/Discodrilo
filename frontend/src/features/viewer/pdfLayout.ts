// Disposición del PDF en páginas continuas (ADR 0027, precisión 63), sin pdf.js
// ni DOM: PdfView reserva con esto el alto de cada página, decide cuáles pinta y
// qué página indica el campo «Página n de N». Se prueba sin canvas.

/** Tamaño de una página (px CSS). */
export interface Size {
  width: number;
  height: number;
}

/** Posición de cada página dentro del contenedor desplazable (px CSS). */
export interface PdfLayout {
  /** Borde superior de cada página (índice 0 = página 1). */
  tops: number[];
  widths: number[];
  heights: number[];
  /** Alto total del contenido, márgenes incluidos (el `scrollHeight` esperado). */
  total: number;
  /** Margen superior e inferior (el `p-4` del contenido). */
  padding: number;
  /** Hueco entre páginas (el `gap` del contenido). */
  gap: number;
}

/**
 * Coloca las páginas una debajo de otra a `scale` (CSS). Los tamaños se
 * redondean hacia abajo como el canvas que pinta pdf.js (`canvasSize`), así que
 * el hueco reservado mide lo mismo que la página pintada.
 */
export function pageLayout(sizes: readonly Size[], scale: number, padding: number, gap: number): PdfLayout {
  const tops: number[] = [];
  const widths: number[] = [];
  const heights: number[] = [];
  let y = padding;
  sizes.forEach((size, index) => {
    if (index > 0) y += gap;
    const width = Math.max(1, Math.floor(size.width * scale));
    const height = Math.max(1, Math.floor(size.height * scale));
    tops.push(y);
    widths.push(width);
    heights.push(height);
    y += height;
  });
  return { tops, widths, heights, total: y + padding, padding, gap };
}

/** Índice (desde 0) de la última página que empieza en `y` o antes; 0 si ninguna. */
function indexAt(layout: PdfLayout, y: number): number {
  let low = 0;
  let high = layout.tops.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (layout.tops[middle]! <= y) low = middle;
    else high = middle - 1;
  }
  return Math.max(0, low);
}

/** Páginas (desde 1) que asoman en la ventana `[top, top + height)`. */
export function visibleRange(layout: PdfLayout, top: number, height: number): { first: number; last: number } {
  const count = layout.tops.length;
  if (count === 0) return { first: 1, last: 1 };
  let first = indexAt(layout, top);
  // `top` cae en el hueco tras la página: la primera visible es la siguiente.
  if (layout.tops[first]! + layout.heights[first]! <= top && first < count - 1) first++;
  let last = indexAt(layout, top + Math.max(0, height) - 1);
  if (last < first) last = first;
  return { first: first + 1, last: last + 1 };
}

/**
 * Página que indica el campo: la que ocupa más alto de la ventana (con empate,
 * la de más arriba). Al final del documento, la última, aunque sea corta y otra
 * ocupe más: si no, nunca se llegaría a ver «N de N».
 */
export function currentPage(layout: PdfLayout, top: number, height: number): number {
  const count = layout.tops.length;
  if (count === 0) return 1;
  const max = layout.total - height;
  if (max > 0 && top >= max - 1) return count;
  const { first, last } = visibleRange(layout, top, height);
  let best = first;
  let bestShown = -1;
  for (let page = first; page <= last; page++) {
    const start = layout.tops[page - 1]!;
    const end = start + layout.heights[page - 1]!;
    const shown = Math.min(end, top + height) - Math.max(start, top);
    if (shown > bestShown) {
      best = page;
      bestShown = shown;
    }
  }
  return best;
}

/**
 * Desplazamiento que deja la página `page` arriba con el hueco entre páginas
 * encima (sin asomar la anterior); la primera, con su margen.
 */
export function scrollTopFor(layout: PdfLayout, page: number): number {
  const index = Math.min(Math.max(page, 1), layout.tops.length) - 1;
  if (index <= 0) return 0;
  return Math.max(0, layout.tops[index]! - layout.gap);
}

/** Punto de lectura: página y fracción recorrida de ella (con su hueco) en el borde superior. */
export interface Anchor {
  index: number;
  fraction: number;
}

/** Punto de lectura que hay en `top` (para conservarlo al cambiar zoom, ancho o tamaños). */
export function anchorAt(layout: PdfLayout, top: number): Anchor | null {
  if (layout.tops.length === 0 || top <= 0) return null;
  const index = indexAt(layout, top);
  const span = layout.heights[index]! + layout.gap;
  return { index, fraction: (top - layout.tops[index]!) / span };
}

/** `top` del mismo punto de lectura en otra disposición. */
export function topForAnchor(layout: PdfLayout, anchor: Anchor | null): number {
  if (!anchor || layout.tops.length === 0) return 0;
  const index = Math.min(anchor.index, layout.tops.length - 1);
  return Math.max(0, layout.tops[index]! + anchor.fraction * (layout.heights[index]! + layout.gap));
}
