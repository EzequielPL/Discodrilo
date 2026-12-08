// Reanudación tras cerrar la pestaña (ADR 0026): huellas que tus-js-client guarda.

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

export function forgetStored(fingerprint: string) {
  forgetByPrefix(`tus::${fingerprint}::`);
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
