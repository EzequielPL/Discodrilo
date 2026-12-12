import { useSyncExternalStore } from "react";

/** Tamaño de 1rem en px si no se puede medir (base del navegador). */
export const BASE_REM_PX = 16;

/**
 * Media queries en las que cambia el `font-size` de `html` (index.css, ADR 0027
 * §50). Si se cambian allí, se cambian aquí: un cambio de tamaño que cruce una
 * de ellas vuelve a medir.
 */
const SCALE_QUERIES = ["(min-width: 64rem)", "(min-width: 96rem)"];

/** Px de 1rem ahora mismo (16 × la escala de escritorio × la base del usuario). */
export function remPx(): number {
  if (typeof window === "undefined" || typeof window.getComputedStyle !== "function") {
    return BASE_REM_PX;
  }
  const size = Number.parseFloat(window.getComputedStyle(document.documentElement).fontSize);
  return Number.isFinite(size) && size > 0 ? size : BASE_REM_PX;
}

function subscribe(onChange: () => void): () => void {
  if (typeof window.matchMedia !== "function") return () => {};
  const lists = SCALE_QUERIES.map((query) => window.matchMedia(query));
  for (const list of lists) list.addEventListener("change", onChange);
  return () => {
    for (const list of lists) list.removeEventListener("change", onChange);
  };
}

/**
 * Px de 1rem, reactivo a los cambios de escala por breakpoint. Lo usan las
 * medidas que se hacen en JS (alto de fila del listado virtual, ancho del PDF)
 * para que coincidan con el CSS, que va en rem.
 */
export function useRemPx(): number {
  return useSyncExternalStore(subscribe, remPx, () => BASE_REM_PX);
}
