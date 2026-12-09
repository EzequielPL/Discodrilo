// Cálculos de escala del visor de PDF (ADR 0027 §12), sin pdf.js: PdfView los
// usa sin cargar el chunk de pdf.js y se prueban sin canvas.

/** Zoom mínimo y máximo (escala CSS: 1 = 100 %). */
export const MIN_SCALE = 0.25;
export const MAX_SCALE = 4;

/**
 * Píxeles máximos del canvas (ancho × alto ya multiplicados por la densidad de
 * pantalla): 2^24, el `maxCanvasPixels` por defecto de pdf.js. Más que eso
 * agota memoria o el navegador deja el canvas en blanco.
 */
export const MAX_CANVAS_PIXELS = 2 ** 24;

/** Acota una escala CSS al intervalo del zoom. */
export function clampScale(scale: number): number {
  if (!Number.isFinite(scale)) return 1;
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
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
