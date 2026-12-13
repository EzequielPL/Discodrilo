import { useEffect, useSyncExternalStore, type RefObject } from "react";

/**
 * Alto que ocupa el panel de subidas en la parte inferior de la ventana: de su
 * borde superior al pie (incluye el margen de abajo), en px; 0 si no se ve.
 * En escritorio el panel flota abajo a la derecha del contenido (ADR 0027 §58)
 * y lo que queda debajo se reserva para que siga siendo alcanzable: el final de
 * la lista del explorador, el final de las demás páginas y los avisos. Para el
 * CSS se publica también como `--upload-panel-space` en `html`.
 */
let space = 0;
const listeners = new Set<() => void>();

function setSpace(next: number) {
  if (next === space) return;
  space = next;
  document.documentElement.style.setProperty("--upload-panel-space", `${next}px`);
  for (const listener of listeners) listener();
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

export function useUploadPanelSpace(): number {
  return useSyncExternalStore(subscribe, () => space, () => 0);
}

/** Mide el panel mientras se muestra (`shown`) y publica su alto. */
export function usePublishPanelSpace(ref: RefObject<HTMLElement | null>, shown: boolean) {
  useEffect(() => {
    const panel = ref.current;
    if (!shown || !panel) return;
    const measure = () => {
      const top = panel.getBoundingClientRect().top;
      setSpace(Math.max(0, Math.ceil(window.innerHeight - top)));
    };
    measure();
    window.addEventListener("resize", measure);
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    observer?.observe(panel);
    return () => {
      window.removeEventListener("resize", measure);
      observer?.disconnect();
      setSpace(0);
    };
  }, [ref, shown]);
}
