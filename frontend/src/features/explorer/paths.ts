// Rutas del explorador: `/s/<share>/<seg1>/<seg2>…`, cada segmento codificado aparte.

/** Separa una ruta de share ("a/b") en segmentos sin vacíos. */
export function splitPath(path: string): string[] {
  return path.split("/").filter(Boolean);
}

/** URL del explorador para una carpeta del share ("" = raíz). */
export function explorerHref(shareId: string, path = ""): string {
  const segments = splitPath(path).map(encodeURIComponent);
  return `/s/${encodeURIComponent(shareId)}/${segments.join("/")}`;
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * Ruta dentro del share a partir del `pathname` (aún codificado) de la URL.
 * Se analiza el pathname y no el parámetro del router para controlar la
 * decodificación segmento a segmento (nombres con `%`, `#`, `?`…).
 */
export function pathFromPathname(pathname: string): string {
  const segments = pathname.split("/").filter(Boolean);
  // segments[0] = "s", segments[1] = id del share.
  return segments.slice(2).map(decodeSegment).join("/");
}

export interface Crumb {
  name: string;
  path: string;
}

/** Migas de la ruta (sin la raíz). */
export function crumbs(path: string): Crumb[] {
  const segments = splitPath(path);
  return segments.map((name, index) => ({ name, path: segments.slice(0, index + 1).join("/") }));
}

/**
 * Carpeta que contiene `path` (relativa al share) como «share/carpeta»; en la
 * raíz, solo el nombre del share. No repite el nombre del elemento. La usan la
 * papelera («Ubicación original») y los resultados de búsqueda.
 */
export function folderText(shareName: string, path: string): string {
  const parent = splitPath(path).slice(0, -1);
  return parent.length ? `${shareName}/${parent.join("/")}` : shareName;
}

/** Carpeta que contiene `path` ("" si está en la raíz). */
export function parentPath(path: string): string {
  return splitPath(path).slice(0, -1).join("/");
}

/** Una carpeta del share, para decir a dónde va o vuelve algo: «share/carpeta». */
export function destinationText(shareName: string, path: string): string {
  return path ? `«${shareName}/${path}»` : `«${shareName}»`;
}

/** Foco al llegar a una carpeta: primera fila al entrar, o la fila de la que se viene al volver. */
export type Arrival = { kind: "first" } | { kind: "entry"; path: string } | null;

/**
 * Qué enfocar al pasar de `previous` a `next` dentro del mismo share. Si `next`
 * es un antepasado (Atrás, migas), la fila de su hija camino de `previous`; si
 * es un descendiente (abrir una carpeta), la primera fila; si no, nada.
 */
export function arrivalFocus(previous: string, next: string): Arrival {
  const from = splitPath(previous);
  const to = splitPath(next);
  const isPrefix = (short: string[], long: string[]) =>
    short.length < long.length && short.every((segment, index) => segment === long[index]);
  if (isPrefix(to, from)) return { kind: "entry", path: from.slice(0, to.length + 1).join("/") };
  if (isPrefix(from, to)) return { kind: "first" };
  return null;
}
