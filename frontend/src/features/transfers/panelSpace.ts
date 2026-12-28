import { useEffect, type RefObject } from "react";
import { publishSpace } from "@/lib/publishSpace";

/**
 * Mide el panel de subidas mientras se muestra (`shown`) y publica en `html`, como
 * `--upload-panel-space`, lo que ocupa al pie de la ventana: de su borde superior
 * al final (con el margen y, en móvil, el menú de debajo), en px; 0 si no se ve. Solo la usa lo que
 * también flota (avisos y, en móvil, el botón «Subir» y la barra de selección) para
 * ponerse encima: el contenido de la página no reserva sitio ni se mueve con el
 * panel (ADR 0027 §91).
 */
export function usePublishPanelSpace(ref: RefObject<HTMLElement | null>, shown: boolean) {
  useEffect(() => {
    const panel = ref.current;
    if (!shown || !panel) return;
    return publishSpace(
      "--upload-panel-space",
      panel,
      () => window.innerHeight - panel.getBoundingClientRect().top,
    );
  }, [ref, shown]);
}
