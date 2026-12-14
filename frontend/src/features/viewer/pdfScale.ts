// Cálculos de escala del visor de PDF (ADR 0027 §15 y precisión 32), sin
// pdf.js: PdfView los usa sin cargar el chunk de pdf.js y se prueban sin canvas.

/** Zoom mínimo y máximo (escala CSS: 1 = 100 %). */
export const MIN_SCALE = 0.25;
export const MAX_SCALE = 4;

/**
 * Píxeles máximos del canvas (ancho × alto ya multiplicados por la densidad de
 * pantalla): 2^24, el `maxCanvasPixels` por defecto de pdf.js. Más que eso
 * agota memoria o el navegador deja el canvas en blanco.
 */
export const MAX_CANVAS_PIXELS = 2 ** 24;

/**
 * Ancho máximo de la página al «ajustar al ancho» (px CSS). En escritorio el
 * ancho completo de la ventana daba ≈ 240 % en un A4 (solo se veía el tercio
 * superior con letra enorme); 900 px dejan un A4 a ≈ 150 %. En pantallas más
 * estrechas se ajusta al ancho disponible (ADR 0027, precisión 32).
 */
export const MAX_FIT_WIDTH = 900;

/** Margen horizontal al ajustar al ancho (px CSS): el `p-4` del contenedor. */
export const FIT_PADDING = 32;

/** Ancho mínimo al que se ajusta, aunque el contenedor aún no se haya medido. */
const MIN_FIT_WIDTH = 100;

/**
 * Ancho (px CSS) al que se pinta la página en «ajustar al ancho» dentro de un
 * contenedor de `available` px: el disponible menos el margen, sin pasar de
 * {@link MAX_FIT_WIDTH}. La escala resultante se acota después a 25–400 % y el
 * canvas a {@link MAX_CANVAS_PIXELS}, como cualquier otra.
 *
 * `remPx` es el tamaño real de 1rem: en escritorio la interfaz crece (ADR 0027
 * §50) y el margen (`p-4`) y el tope crecen con ella, como con el zoom del
 * navegador. Con la base de 16 px son los 32 y 900 px de arriba.
 */
export function fitWidth(available: number, remPx = 16): number {
  const factor = Number.isFinite(remPx) && remPx > 0 ? remPx / 16 : 1;
  const inner = Number.isFinite(available) ? available - FIT_PADDING * factor : 0;
  return Math.min(MAX_FIT_WIDTH * factor, Math.max(MIN_FIT_WIDTH, inner));
}

/** Acota una escala CSS al intervalo del zoom. */
export function clampScale(scale: number): number {
  if (!Number.isFinite(scale)) return 1;
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
}

/**
 * Zoom del visor relativo a «ajustar al ancho», que es el 100 % (ADR 0027 §66):
 * de 25 a 400 %. La escala de pintado es la de ajustar por este zoom.
 */
export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 4;

/** Acota una escala de pintado: la de ajustar (25–400 %) por el zoom (25–400 %). */
export function clampRenderScale(scale: number): number {
  if (!Number.isFinite(scale)) return 1;
  return Math.min(MAX_SCALE * MAX_ZOOM, Math.max(MIN_SCALE * MIN_ZOOM, scale));
}

export interface CanvasSize {
  /** Tamaño del canvas en píxeles del dispositivo. */
  width: number;
  height: number;
  /** Tamaño mostrado en px CSS (no cambia al limitar el canvas). */
  cssWidth: number;
  cssHeight: number;
  /** Píxeles de canvas por px CSS: `devicePixelRatio`, o menos si no cabe. */
  ratio: number;
}

/**
 * Tamaño del canvas para una página de `cssWidth` × `cssHeight` px CSS con
 * densidad `devicePixelRatio`. Si el resultado supera {@link MAX_CANVAS_PIXELS}
 * se reduce la resolución de render (se ve algo más borroso) sin cambiar el
 * tamaño en pantalla.
 */
export function canvasSize(
  cssWidth: number,
  cssHeight: number,
  devicePixelRatio: number,
  maxPixels = MAX_CANVAS_PIXELS,
): CanvasSize {
  const width = Math.max(1, Math.floor(cssWidth));
  const height = Math.max(1, Math.floor(cssHeight));
  const wanted = devicePixelRatio > 0 && Number.isFinite(devicePixelRatio) ? devicePixelRatio : 1;
  const fits = Math.sqrt(maxPixels / (cssWidth * cssHeight));
  const ratio = Math.min(wanted, Number.isFinite(fits) ? fits : wanted);
  return {
    width: Math.max(1, Math.floor(cssWidth * ratio)),
    height: Math.max(1, Math.floor(cssHeight * ratio)),
    cssWidth: width,
    cssHeight: height,
    ratio,
  };
}
