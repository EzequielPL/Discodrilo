import {
  File,
  FileArchive,
  FileCode,
  FileImage,
  FileMusic,
  FileSpreadsheet,
  FileText,
  FileVideoCamera,
  Folder,
  Link2Off,
  type LucideIcon,
} from "lucide-react";
import type { Entry } from "@/types/api";
import { iconKind, type IconKind } from "./describe";

const ICONS: Record<IconKind, LucideIcon> = {
  folder: Folder,
  disabled: Link2Off,
  image: FileImage,
  video: FileVideoCamera,
  audio: FileMusic,
  text: FileText,
  archive: FileArchive,
  code: FileCode,
  sheet: FileSpreadsheet,
  file: File,
};

export function EntryIcon({ entry }: { entry: Entry }) {
  const kind = iconKind(entry);
  const Icon = ICONS[kind];
  // Todos en `muted`: el acento queda para la acción principal y la selección (ADR 0027 §73).
  return <Icon aria-hidden="true" className="size-5 shrink-0 text-muted" />;
}
