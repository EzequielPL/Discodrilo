/**
 * Lo que este navegador ya ha mostrado de la última versión (ADR 0031): si salió el
 * aviso emergente y si se abrió «Notificaciones». Es una comodidad de quien mira, no
 * un dato de la aplicación: no va al servidor.
 */
const KEYS = {
  announced: "discodrilo:version-avisada",
  opened: "discodrilo:version-vista",
};

export type Seen = keyof typeof KEYS;

export function readSeen(kind: Seen): string | null {
  try {
    return localStorage.getItem(KEYS[kind]);
  } catch {
    // Almacenamiento bloqueado por el navegador: como si no se hubiera visto.
    return null;
  }
}

export function writeSeen(kind: Seen, version: string) {
  try {
    localStorage.setItem(KEYS[kind], version);
  } catch {
    // Sin almacenamiento solo dura hasta recargar.
  }
}
