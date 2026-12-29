import { createContext, useContext, useEffect, useState, type RefObject } from "react";

export const ToastSpaceContext = createContext(0);

/**
 * Lo que ocupan los avisos en escritorio, en px desde el pie de la ventana; 0 si no hay
 * ninguno. En móvil no dice nada: allí salen arriba.
 */
export function useToastSpace(): number {
  return useContext(ToastSpaceContext);
}

/** Mide la pila de avisos mientras tiene alguno (`shown`). */
export function useMeasureToastSpace(ref: RefObject<HTMLElement | null>, shown: boolean): number {
  const [space, setSpace] = useState(0);
  useEffect(() => {
    const stack = ref.current;
    if (!shown || !stack) return;
    const update = () => setSpace(Math.ceil(window.innerHeight - stack.getBoundingClientRect().top));
    update();
    window.addEventListener("resize", update);
    const sizes = typeof ResizeObserver === "function" ? new ResizeObserver(update) : null;
    sizes?.observe(stack);
    // El panel de subidas la sube o la baja sin cambiarla de tamaño (publishSpace).
    const moves = new MutationObserver(update);
    moves.observe(document.documentElement, { attributeFilter: ["style"] });
    return () => {
      window.removeEventListener("resize", update);
      sizes?.disconnect();
      moves.disconnect();
      setSpace(0);
    };
  }, [ref, shown]);
  return space;
}
