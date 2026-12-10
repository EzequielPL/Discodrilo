import { useEffect } from "react";

export const APP_NAME = "Discodrilo";

/** Títulos activos: gana el de mayor prioridad y, a igualdad, el último montado. */
const active = new Map<symbol, { title: string; priority: number }>();

function apply() {
  let best: { title: string; priority: number } | null = null;
  for (const entry of active.values()) {
    if (!best || entry.priority >= best.priority) best = entry;
  }
  document.title = best ? `${best.title} — ${APP_NAME}` : APP_NAME;
}

/**
 * Título de la pestaña: «<página> — Discodrilo». Lo que se superpone a una
 * página (el visor sobre el explorador) usa una prioridad mayor; al desmontarse
 * vuelve el título de debajo. Los efectos de los hijos corren antes que los del
 * padre, por eso no basta con «el último que escribe gana».
 */
export function useDocumentTitle(title: string | null | undefined, priority = 0) {
  useEffect(() => {
    if (!title) return;
    const key = Symbol(title);
    active.set(key, { title, priority });
    apply();
    return () => {
      active.delete(key);
      apply();
    };
  }, [title, priority]);
}
