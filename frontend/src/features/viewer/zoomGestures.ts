// Cálculos del zoom con gestos del visor (ADR 0027 §65), sin DOM: el hook
// `useZoomGestures` y los visores los usan, y se prueban sin navegador.

/** Px de rueda por «línea» o «página» (`deltaMode` 1 y 2), como Chrome. */
const LINE_PX = 16;
const PAGE_PX = 800;

/**
 * Tope del desplazamiento de rueda que cuenta por evento: un clic de rueda del
 * ratón (≈ 100 px) amplía ×1,25 como los botones; el pellizco del trackpad
 * (Ctrl + rueda con desplazamientos de pocos px) sigue al gesto con suavidad.
 */
const WHEEL_CAP = 30;
const WHEEL_RATE = Math.log(1.25) / WHEEL_CAP;

/** Factor de zoom de un evento Ctrl + rueda (o pellizco del trackpad). */
export function wheelZoomFactor(deltaY: number, deltaMode = 0): number {
  if (!Number.isFinite(deltaY)) return 1;
  const px = deltaMode === 1 ? deltaY * LINE_PX : deltaMode === 2 ? deltaY * PAGE_PX : deltaY;
  const capped = Math.max(-WHEEL_CAP, Math.min(WHEEL_CAP, px));
  return Math.exp(-capped * WHEEL_RATE);
}

/** Distancia entre dos puntos táctiles. */
export function pinchDistance(a: { clientX: number; clientY: number }, b: { clientX: number; clientY: number }) {
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
}

/**
 * Desplazamiento (en un eje) que deja bajo el punto `point` (px desde el borde
 * del contenedor) lo mismo que antes de ampliar el contenido `ratio` veces. El
 * contenido está centrado en su caja (`w-max min-w-full`, centrado), así que la
 * cuenta se hace desde el centro: vale también cuando cabía y no se desplazaba.
 * El navegador acota el resultado al recorrido posible.
 */
export function scrollForZoom(
  scroll: number,
  size: number,
  newSize: number,
  point: number,
  ratio: number,
): number {
  const fromCenter = scroll + point - size / 2;
  return fromCenter * ratio + newSize / 2 - point;
}
