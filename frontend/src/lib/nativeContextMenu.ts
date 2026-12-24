/** Campos en los que se escribe: conservan el menú del navegador (pegar, copiar, ortografía). */
const TEXT_FIELD =
  'textarea, [contenteditable]:not([contenteditable="false"]), input:not([type="checkbox"], [type="radio"], [type="file"], [type="range"])';

/**
 * Pulsación larga con el dedo. Donde `contextmenu` aún no es un PointerEvent
 * (no trae `pointerType`), decide si la pantalla no tiene puntero que se pose.
 */
export function fromTouch(event: MouseEvent): boolean {
  const type = (event as Partial<PointerEvent>).pointerType;
  if (type !== undefined) return type === "touch";
  return window.matchMedia?.("(hover: none)")?.matches ?? false;
}

/**
 * Quita el menú contextual del navegador en toda la aplicación (ADR 0027 §94);
 * donde hay menú propio, lo abre su componente. Quedan fuera los campos de texto
 * y la pulsación larga, con la que se selecciona texto y se abren enlaces en el
 * móvil. Escucha en `window` y devuelve la función que lo retira.
 */
export function blockNativeContextMenu(target: Window = window): () => void {
  function block(event: MouseEvent) {
    if (fromTouch(event)) return;
    if (event.target instanceof Element && event.target.closest(TEXT_FIELD)) return;
    event.preventDefault();
  }
  target.addEventListener("contextmenu", block);
  return () => target.removeEventListener("contextmenu", block);
}
