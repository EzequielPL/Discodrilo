import { splitPath } from "@/features/explorer/paths";
import type { Place } from "./queries";

/** Nombre de la carpeta, o el del disco si es el disco entero. */
export function placeName({ mount, path }: Place): string {
  return splitPath(path).at(-1) ?? mount;
}

/** «Disco E › Trabajo › Documentos». */
export function placeText({ mount, path }: Place): string {
  return [mount, ...splitPath(path)].join(" › ");
}
