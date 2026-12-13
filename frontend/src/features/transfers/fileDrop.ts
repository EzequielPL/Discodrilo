/** El arrastre trae archivos del sistema (no texto ni enlaces de la propia página). */
export function hasFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes("Files");
}

/**
 * Impide que soltar archivos fuera de una zona de subida haga que el navegador
 * los abra y saque al usuario de la aplicación (ADR 0027 §52). Escucha en
 * `window`, así que llega después del overlay de arrastre (`document`): si este
 * ya aceptó el arrastre (`defaultPrevented`), no hace nada. Si no, cancela el
 * comportamiento por defecto con `dropEffect = "none"` (el cursor indica que no
 * se puede soltar) sin mostrar nada ni subir nada (§7: el overlay solo con
 * `editar`). Solo actúa con archivos externos: arrastrar texto o enlaces no cambia.
 * Devuelve la función que lo retira.
 */
export function blockStrayFileDrops(target: Window = window): () => void {
  function refuse(event: DragEvent) {
    if (event.defaultPrevented || !hasFiles(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
  }
  function swallow(event: DragEvent) {
    if (event.defaultPrevented || !hasFiles(event)) return;
    event.preventDefault();
  }
  target.addEventListener("dragover", refuse);
  target.addEventListener("drop", swallow);
  return () => {
    target.removeEventListener("dragover", refuse);
    target.removeEventListener("drop", swallow);
  };
}
