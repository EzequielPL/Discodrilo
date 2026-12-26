import { useState } from "react";

const KEY = "discodrilo:vista-carpetas";

export type FolderViewMode = "lista" | "cuadricula";

function read(): FolderViewMode {
  try {
    return localStorage.getItem(KEY) === "lista" ? "lista" : "cuadricula";
  } catch {
    // Almacenamiento bloqueado por el navegador: cuadrícula, como la primera vez.
    return "cuadricula";
  }
}

/** Cómo se ven las carpetas de un listado: una sola vista para todas; se recuerda en este navegador. */
export function useFolderView(): [FolderViewMode, (next: FolderViewMode) => void] {
  const [view, setView] = useState(read);
  function change(next: FolderViewMode) {
    setView(next);
    try {
      localStorage.setItem(KEY, next);
    } catch {
      // Sin almacenamiento solo dura hasta recargar.
    }
  }
  return [view, change];
}
