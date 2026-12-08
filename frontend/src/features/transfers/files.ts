// Selección de archivos para subir (RF-5, ADR 0026 punto 6): exclusiones y rutas.

/** Nombres de sistema que nunca se suben (sin distinguir mayúsculas). */
const SYSTEM_NAMES = new Set([".ds_store", "thumbs.db", "desktop.ini"]);

/**
 * `true` si un componente de ruta no se sube: `.DS_Store`, `Thumbs.db`,
 * `desktop.ini`, `._*` y cualquier nombre oculto (que empieza por `.`).
 */
export function isExcludedName(name: string): boolean {
  const lower = name.toLowerCase();
  return name.startsWith(".") || lower.startsWith("._") || SYSTEM_NAMES.has(lower);
}

/** `true` si algún componente de la ruta relativa está excluido. */
export function isExcludedPath(relativePath: string): boolean {
  return segments(relativePath).some(isExcludedName);
}

function segments(path: string): string[] {
  return path.split("/").filter(Boolean);
}

/**
 * Ruta de destino relativa al share (sin `/` inicial): `<carpeta actual>/<ruta
 * relativa del archivo>`. La carpeta actual es "" en la raíz del share.
 */
export function uploadPath(folder: string, relativePath: string): string {
  return [...segments(folder), ...segments(relativePath)].join("/");
}

/** Archivo elegido junto con su ruta relativa a lo que se seleccionó o soltó. */
export interface PickedFile {
  file: File;
  /** "foto.jpg" o, en una carpeta, "Viaje/2024/foto.jpg". */
  relativePath: string;
}

/** Resultado de recoger archivos: los que se suben y cuántos se omitieron. */
export interface Picked {
  files: PickedFile[];
  excluded: number;
}

function splitExcluded(files: PickedFile[], alreadyExcluded = 0): Picked {
  const kept: PickedFile[] = [];
  let excluded = alreadyExcluded;
  for (const item of files) {
    if (isExcludedPath(item.relativePath)) excluded += 1;
    else kept.push(item);
  }
  return { files: kept, excluded };
}

/**
 * Archivos de un `<input type="file">`. Con `webkitdirectory`, cada archivo trae
 * `webkitRelativePath` ("Carpeta/sub/archivo"); sin él, basta el nombre.
 */
export function fromFileList(list: FileList | File[]): Picked {
  const files = Array.from(list, (file) => ({
    file,
    relativePath: file.webkitRelativePath || file.name,
  }));
  return splitExcluded(files);
}

/**
 * Archivos de un arrastre. Las entradas (`webkitGetAsEntry`) se leen durante el
 * evento `drop`, que es cuando el navegador las expone; después se recorren las
 * carpetas de forma asíncrona. Las carpetas excluidas no se recorren.
 */
export function entriesFromDataTransfer(data: DataTransfer): FileSystemEntry[] | File[] {
  const items = Array.from(data.items ?? []).filter((item) => item.kind === "file");
  if (items.length > 0 && typeof items[0]?.webkitGetAsEntry === "function") {
    return items
      .map((item) => item.webkitGetAsEntry())
      .filter((entry): entry is FileSystemEntry => entry !== null);
  }
  return Array.from(data.files ?? []);
}

export async function collectDropped(roots: FileSystemEntry[] | File[]): Promise<Picked> {
  if (roots.every((root) => root instanceof File)) return fromFileList(roots as File[]);
  const files: PickedFile[] = [];
  let excluded = 0;

  async function walk(entry: FileSystemEntry, prefix: string): Promise<void> {
    const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (isExcludedName(entry.name)) {
      excluded += 1;
      return;
    }
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) =>
        (entry as FileSystemFileEntry).file(resolve, reject),
      );
      files.push({ file, relativePath });
    } else if (entry.isDirectory) {
      for (const child of await readAll(entry as FileSystemDirectoryEntry)) {
        await walk(child, relativePath);
      }
    }
  }

  for (const root of roots as FileSystemEntry[]) await walk(root, "");
  return splitExcluded(files, excluded);
}

/** `readEntries` devuelve las entradas por tandas: se llama hasta que no quedan. */
async function readAll(directory: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  const reader = directory.createReader();
  const all: FileSystemEntry[] = [];
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
      reader.readEntries(resolve, reject),
    );
    if (batch.length === 0) return all;
    all.push(...batch);
  }
}
