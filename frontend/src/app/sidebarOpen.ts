import { useState } from "react";

const KEY = "discodrilo:menu-lateral";

function read(): boolean {
  try {
    return localStorage.getItem(KEY) !== "contraido";
  } catch {
    // Almacenamiento bloqueado por el navegador: desplegado, como la primera vez.
    return true;
  }
}

/** Si el menú lateral de escritorio está desplegado; se recuerda en este navegador (ADR 0027 §87). */
export function useSidebarOpen(): [boolean, () => void] {
  const [open, setOpen] = useState(read);
  function toggle() {
    const next = !open;
    setOpen(next);
    try {
      localStorage.setItem(KEY, next ? "desplegado" : "contraido");
    } catch {
      // Sin almacenamiento solo dura hasta recargar.
    }
  }
  return [open, toggle];
}
