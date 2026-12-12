import { createContext, useContext } from "react";

/**
 * Hueco de la barra superior (entre la marca y la cuenta) que una página puede
 * ocupar con un portal: el explorador pone ahí su buscador en escritorio
 * (ADR 0027 §46). `null` mientras no existe o fuera del layout autenticado.
 */
export const HeaderSlotContext = createContext<HTMLElement | null>(null);

export function useHeaderSlot(): HTMLElement | null {
  return useContext(HeaderSlotContext);
}
