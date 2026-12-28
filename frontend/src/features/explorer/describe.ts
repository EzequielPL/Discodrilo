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

/** Extensiones de cada icono, según el tipo que les da el servidor (`mime_for`). */
const EXTENSIONS: Partial<Record<IconKind, string>> = {
  image:
    "apng arw avif bmp cr2 cr3 dng gif heic heif ico jfif jp2 jpe jpeg jpg jxl nef orf png raf raw rw2 svg tga tif tiff webp",
  video: "3g2 3gp asf avi dv f4v flv m2ts m4v mkv mov mp4 mpeg mpg mts ogv ts vob webm wmv",
  audio: "aac ac3 aiff flac m3u m3u8 m4a m4b mid midi mka mp3 oga ogg opus wav weba wma",
  pdf: "pdf",
  archive: "7z gz rar tar zip",
  sheet: "csv ods xls xlsx",
  code: "htm html js json jsx mjs",
  text: "c cfg conf cpp cs css doc docx h hpp ini log lua markdown md odt py rs rtf scss toml tsv txt vcf vtt xml yaml yml",
};

const ICON_BY_EXTENSION = new Map(
  Object.entries(EXTENSIONS).flatMap(([icon, extensions]) =>
    extensions.split(" ").map((extension) => [extension, icon as IconKind] as const),
  ),
);

/** Icono de un archivo del que solo se sabe el nombre (papelera): el del explorador. */
export function iconKindByName(name: string): IconKind {
  const dot = name.lastIndexOf(".");
  return (dot > 0 && ICON_BY_EXTENSION.get(name.slice(dot + 1).toLowerCase())) || "file";
}
