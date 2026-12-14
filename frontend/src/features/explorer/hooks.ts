import { useEffect, useState, useSyncExternalStore } from "react";

/** Coincidencia de una media query, reactiva a los cambios de tamaño. */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      if (typeof window.matchMedia !== "function") return () => {};
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    () => typeof window.matchMedia === "function" && window.matchMedia(query).matches,
    () => false,
  );
}

/** Pantallas por debajo del breakpoint `sm` de Tailwind (640px). */
export function useCompactLayout(): boolean {
  return useMediaQuery("(max-width: 639px)");
}

/**
 * Pantallas por debajo del breakpoint `md` de Tailwind (48rem, medido con la
 * base del navegador como el CSS): menú principal en franja de iconos y
 * «Cerrar sesión» como botón de icono (ADR 0027 §64).
 */
export function useMobileNavigation(): boolean {
  return useMediaQuery("not all and (min-width: 48rem)");
}

/** Devuelve `value` cuando lleva `delay` ms sin cambiar. */
export function useDebouncedValue<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}
