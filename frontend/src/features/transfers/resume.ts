// Reanudación tras cerrar la pestaña (ADR 0026): huellas que tus-js-client guarda.

/** Id de la subida a partir de su URL (`…/api/v1/uploads/{id}`). */
export function uploadIdFromUrl(url: string | null): string | null {
  const match = url?.match(/\/uploads\/([^/?#]+)/);
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}

/** Huella de un archivo hacia un destino; tus la usa como clave en localStorage. */
export function fingerprintOf(shareId: string, path: string, file: File): string {
  return `discodrilo::${shareId}::${path}::${file.size}::${file.lastModified}`;
}

/**
 * ¿Hay en este navegador una subida anterior del mismo archivo al mismo destino?
 * tus-js-client guarda sus URL en localStorage con la clave `tus::<huella>::<n>`.
 * Permite reanudar tras cerrar la pestaña volviendo a elegir el archivo (ADR 0026).
 */
export function hasStoredUpload(shareId: string, path: string, file: File): boolean {
  const prefix = `tus::${fingerprintOf(shareId, path, file)}::`;
  try {
    for (let index = 0; index < localStorage.length; index += 1) {
      if (localStorage.key(index)?.startsWith(prefix)) return true;
    }
  } catch {
    return false;
  }
  return false;
}

export function forgetStored(fingerprint: string | undefined) {
  if (fingerprint) forgetByPrefix(`tus::${fingerprint}::`);
}

/** Subidas que este navegador recuerda, con la clave de cada una. */
function storedUploads(): { key: string; uploadId: string }[] {
  const uploads: { key: string; uploadId: string }[] = [];
  try {
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (!key?.startsWith("tus::discodrilo::")) continue;
      const stored = JSON.parse(localStorage.getItem(key) ?? "null") as { uploadUrl?: unknown } | null;
      const uploadId =
        typeof stored?.uploadUrl === "string" ? uploadIdFromUrl(stored.uploadUrl) : null;
      if (uploadId) uploads.push({ key, uploadId });
    }
  } catch {
    // Sin almacenamiento local (o con datos ajenos) basta con lo que haya.
  }
  return uploads;
}

/** Id de las subidas sin terminar que este navegador recuerda. */
export function storedUploadIds(): string[] {
  return storedUploads().map(({ uploadId }) => uploadId);
}

/** Olvida una subida por su id: la huella puede ser de un archivo que ya no se tiene a mano. */
export function forgetStoredUpload(uploadId: string) {
  for (const stored of storedUploads()) {
    if (stored.uploadId === uploadId) forgetByPrefix(stored.key);
  }
}

/**
 * Fecha de modificación (ms) del archivo con el que se empezó la subida, si fue en este
 * navegador: es la penúltima parte de la clave (`tus::<huella>::<n>`).
 */
export function storedLastModified(uploadId: string): number | null {
  const key = storedUploads().find((stored) => stored.uploadId === uploadId)?.key;
  const value = Number(key?.split("::").at(-2));
  return Number.isFinite(value) ? value : null;
}

/** Olvida todas las subidas de Discodrilo guardadas en este navegador (al cerrar sesión). */
export function forgetAllStored() {
  forgetByPrefix("tus::discodrilo::");
}

function forgetByPrefix(prefix: string) {
  try {
    const keys: string[] = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key?.startsWith(prefix)) keys.push(key);
    }
    for (const key of keys) localStorage.removeItem(key);
  } catch {
    // Sin almacenamiento local no hay nada que olvidar.
  }
}
