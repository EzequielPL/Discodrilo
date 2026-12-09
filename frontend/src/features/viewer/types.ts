// Tipos previsualizables (ADR 0027 §2). Copia exacta de la lista cerrada del
// servidor (`backend/src/preview/mod.rs`): la interfaz decide sin petición qué
// visor usar y muestra «No se puede previsualizar» para el resto. El servidor
// vuelve a comprobarlo (415), así que una discrepancia nunca abre nada indebido.

export type PreviewKind = "image" | "pdf" | "text";

const IMAGE_EXTENSIONS = new Set(["jpg", "jpeg", "png", "gif", "webp", "avif", "bmp", "ico", "svg"]);

const TEXT_EXTENSIONS = new Set([
  "txt",
  "md",
  "log",
  "csv",
  "tsv",
  "json",
  "xml",
  "yaml",
  "yml",
  "toml",
  "ini",
  "conf",
  "cfg",
  "env",
  "srt",
  "vtt",
  "nfo",
  "sh",
  "bash",
  "ps1",
  "bat",
  "py",
  "js",
  "mjs",
  "cjs",
  "ts",
  "tsx",
  "jsx",
  "css",
  "scss",
  "html",
  "htm",
  "rs",
  "go",
  "java",
  "kt",
  "c",
  "h",
  "cpp",
  "hpp",
  "cs",
  "rb",
  "php",
  "sql",
  "lua",
  "swift",
  "dockerfile",
  "gitignore",
]);

/**
 * Extensión en minúsculas tras el último punto; `null` sin extensión, con el
 * nombre terminado en punto o empezado por él sin más puntos (".gitignore").
 * Mismas reglas que el servidor.
 */
export function extensionOf(name: string): string | null {
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot === name.length - 1) return null;
  return name.slice(dot + 1).toLowerCase();
}

/** Visor que corresponde a un nombre de archivo, o `null` si no se puede previsualizar. */
export function previewKind(name: string): PreviewKind | null {
  const extension = extensionOf(name);
  if (extension === null) return null;
  if (IMAGE_EXTENSIONS.has(extension)) return "image";
  if (extension === "pdf") return "pdf";
  if (TEXT_EXTENSIONS.has(extension)) return "text";
  return null;
}

/** Límite del texto previsualizable (1 MiB), igual que el servidor. */
export const MAX_TEXT_BYTES = 1_048_576;
