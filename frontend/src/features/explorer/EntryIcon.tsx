import { FileIcon } from "@/components/ui/FileIcon";
import type { Entry } from "@/types/api";
import { iconKind } from "./describe";

export function EntryIcon({ entry }: { entry: Entry }) {
  // Todos en `muted`: el acento queda para la acción principal y la selección (ADR 0027 §73).
  return <FileIcon name={iconKind(entry)} />;
}
