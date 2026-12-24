import { createContext, useContext } from "react";

/** Abre el buscador flotante; `null` si no hay ninguna carpeta en la que buscar. */
export const OpenSearchContext = createContext<(() => void) | null>(null);

export function useOpenSearch(): (() => void) | null {
  return useContext(OpenSearchContext);
}
