import { formatBytes, formatDate, formatDay } from "@/lib/format";
import type { Entry } from "@/types/api";

/** Tamaño legible; "—" para carpetas y elementos sin tamaño. */
export function sizeText(entry: Entry): string {
  return entry.kind === "file" && entry.size !== null ? formatBytes(entry.size) : "—";
}

export function dateText(entry: Entry): string {
  return entry.modified ? formatDate(entry.modified) : "—";
}

/** Solo el día: la fecha de las tarjetas de carpeta. */
export function dayText(entry: Entry): string {
  return entry.modified ? formatDay(entry.modified) : "—";
}

const EXACT: Record<string, string> = {
  "application/pdf": "PDF",
  "application/json": "JSON",
  "application/xml": "XML",
  "text/csv": "Hoja de cálculo",
  "application/zip": "Archivo comprimido",
  "application/gzip": "Archivo comprimido",
  "application/x-tar": "Archivo comprimido",
  "application/x-7z-compressed": "Archivo comprimido",
  "application/vnd.rar": "Archivo comprimido",
  "application/x-rar-compressed": "Archivo comprimido",
  "application/msword": "Documento",
  "application/rtf": "Documento",
  "application/vnd.ms-excel": "Hoja de cálculo",
  "application/vnd.ms-powerpoint": "Presentación",
  "application/javascript": "Código",
  "text/javascript": "Código",
  "text/html": "HTML",
  "text/markdown": "Markdown",
};

const FAMILY: Record<string, string> = {
  image: "Imagen",
  video: "Vídeo",
  audio: "Audio",
  text: "Texto",
  font: "Fuente",
};

/** Etiqueta del tipo para la columna "Tipo". */
export function kindLabel(entry: Entry): string {
  if (entry.disabled) return "Enlace no disponible";
  if (entry.kind === "dir") return "Carpeta";
  if (entry.kind === "other") return "Otro";
  const mime = entry.mime?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (EXACT[mime]) return EXACT[mime];
  if (mime.includes("spreadsheet")) return "Hoja de cálculo";
  if (mime.includes("presentation")) return "Presentación";
  if (mime.includes("wordprocessing") || mime.includes("opendocument.text")) return "Documento";
  const family = FAMILY[mime.split("/")[0] ?? ""];
  if (family) return family;
  const dot = entry.name.lastIndexOf(".");
  if (dot > 0 && dot < entry.name.length - 1) {
    return `Archivo ${entry.name.slice(dot + 1).toUpperCase()}`;
  }
  return "Archivo";
}

export type IconKind =
  | "folder"
  | "disabled"
  | "image"
  | "video"
  | "audio"
  | "pdf"
  | "text"
  | "archive"
  | "code"
  | "sheet"
  | "file";

export function iconKind(entry: Entry): IconKind {
  if (entry.disabled || entry.kind === "other") return "disabled";
  if (entry.kind === "dir") return "folder";
  const label = kindLabel(entry);
  const mime = entry.mime ?? "";
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  if (label === "Archivo comprimido") return "archive";
  if (label === "Hoja de cálculo") return "sheet";
  if (["Código", "JSON", "XML", "HTML"].includes(label)) return "code";
  if (label === "PDF") return "pdf";
  if (mime.startsWith("text/") || label === "Documento") return "text";
  return "file";
}
