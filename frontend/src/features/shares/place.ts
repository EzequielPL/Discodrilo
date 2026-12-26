import { splitPath } from "@/features/explorer/paths";
import type { AdminShare } from "@/types/api";
import type { Place } from "./queries";

/** Nombre de la carpeta, o el del disco si es el disco entero. */
export function placeName({ mount, path }: Place): string {
  return splitPath(path).at(-1) ?? mount;
}

/** «Disco E › Trabajo › Documentos». */
export function placeText({ mount, path }: Place): string {
  return [mount, ...splitPath(path)].join(" › ");
}

/** Dónde está lo compartido: «Disco entero», «Disco D › Trabajo» o «En Disco D». */
export function locationText(share: Pick<AdminShare, "kind" | "mount" | "path" | "disk">): string {
  if (share.kind === "disk") return "Disco entero";
  const parts = [
    share.path && placeText(share),
    // Montada aparte: su montaje no dice en qué disco está.
    share.disk && share.disk !== share.mount && `En ${share.disk}`,
  ].filter(Boolean);
  return parts.join(" · ") || "Carpeta montada";
}

/** «fotos», «peliculas» y «series»; con `type`, unidas por «o». */
export function quotedList(names: string[], type: "conjunction" | "disjunction" = "conjunction") {
  return new Intl.ListFormat("es", { type }).format(names.map((name) => `«${name}»`));
}
