import { canEditShare } from "@/features/shares/access";
import type { Share } from "@/types/api";

/**
 * Shares cuya papelera puede usar el usuario: permiso `editar` y montaje
 * escribible. Replica `Capability::Restore` del backend (RF-8; el admin ya
 * llega con `editar` en todos y `ro` prevalece). La UI no autoriza: solo decide
 * qué mostrar.
 */
export function trashShares(shares: Share[]): Share[] {
  return shares.filter(canEditShare);
}
