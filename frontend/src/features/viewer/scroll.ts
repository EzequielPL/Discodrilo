/**
 * Si `element` (el que tiene el foco) se desplaza en horizontal y aún puede
 * avanzar hacia `direction` (-1 izquierda, 1 derecha). Solo cuenta el propio
 * elemento: los desplazables del visor (`<pre>`, contenedor del PDF) son
 * enfocables.
 */
export function canScrollHorizontally(element: HTMLElement, direction: -1 | 1): boolean {
  const overflow = getComputedStyle(element).overflowX;
  if (overflow !== "auto" && overflow !== "scroll") return false;
  const max = element.scrollWidth - element.clientWidth;
  if (max <= 0) return false;
  // `scrollLeft` puede tener decimales con zoom del navegador: margen de 1 px.
  return direction < 0 ? element.scrollLeft > 0 : element.scrollLeft < max - 1;
}
