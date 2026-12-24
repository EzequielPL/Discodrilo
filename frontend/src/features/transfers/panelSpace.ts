import { useEffect, type RefObject } from "react";

function setSpace(space: number) {
  document.documentElement.style.setProperty("--upload-panel-space", `${space}px`);
}

/**
 * Mide el panel de subidas mientras se muestra (`shown`) y publica en `html`, como
 * `--upload-panel-space`, lo que ocupa al pie de la ventana: de su borde superior
 * al final (incluye el margen de abajo), en px; 0 si no se ve. Solo la usa lo que
 * también flota (avisos y, en móvil, el botón «Subir» y la barra de selección) para
 * ponerse encima: el contenido de la página no reserva sitio ni se mueve con el
 * panel (ADR 0027 §91).
 */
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
