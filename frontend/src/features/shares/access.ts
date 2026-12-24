import type { Share } from "@/types/api";

/**
 * Si se ofrecen las acciones de edición: permiso `editar` y montaje escribible
 * (`ro` prevalece). La UI no autoriza: solo decide qué mostrar.
 */
export function canEditShare(share: Share): boolean {
  return share.access === "edit" && !share.read_only;
}
