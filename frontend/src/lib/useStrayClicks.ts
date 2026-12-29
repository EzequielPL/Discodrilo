import { useRef } from "react";

/**
 * Abrir con un clic cambia la pantalla a mitad de un doble clic: el segundo cae en lo que
 * acaba de aparecer debajo del puntero (ADR 0027 §142). Aquí se reconoce, porque el primero
 * no se hizo en el mismo sitio.
 */
export function useStrayClicks() {
  const first = useRef<string | null>(null);
  const stray = useRef(false);
  return {
    /** Clic en `place`; `detail` es su número dentro de una serie. True si hay que ignorarlo. */
    click(detail: number, place: string): boolean {
      if (detail <= 1) first.current = place;
      stray.current = detail > 1 && first.current !== place;
      return stray.current;
    },
    /** El doble clic que sigue a esos clics. True si hay que ignorarlo. */
    doubleClick(): boolean {
      const ignore = stray.current;
      stray.current = false;
      return ignore;
    },
    /** Lo pulsado ya ha abierto: los clics que sigan no cuentan. */
    done() {
      first.current = null;
    },
  };
}
