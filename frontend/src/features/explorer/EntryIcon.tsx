import { FileIcon } from "@/components/ui/FileIcon";
import type { Entry } from "@/types/api";
import { iconKind } from "./describe";
import { SelectionMark } from "./SelectionMark";

/** Icono de una entrada. Una carpeta seleccionada, que no tiene casilla, lo cambia por la Marca. */
export function EntryIcon({ entry, selected = false }: { entry: Entry; selected?: boolean }) {
  if (selected && entry.kind === "dir") return <SelectionMark />;
  // Todos en `muted`: el acento queda para la acción principal y la selección (ADR 0027 §73).
  return <FileIcon name={iconKind(entry)} />;
}
