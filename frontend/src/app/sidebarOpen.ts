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

const FOLDED_KEY = "discodrilo:menu-plegados";

function readFolded(): string[] {
  try {
    return (localStorage.getItem(FOLDED_KEY) ?? "").split(",").filter(Boolean);
  } catch {
    return [];
  }
}

/** Grupos plegados del menú lateral («discos», «carpetas»); se recuerdan igual (ADR 0027 §122). */
export function useFoldedGroups(): [string[], (id: string) => void] {
  const [folded, setFolded] = useState(readFolded);
  function toggle(id: string) {
    const next = folded.includes(id) ? folded.filter((other) => other !== id) : [...folded, id];
    setFolded(next);
    try {
      localStorage.setItem(FOLDED_KEY, next.join(","));
    } catch {
      // Sin almacenamiento solo dura hasta recargar.
    }
  }
  return [folded, toggle];
}
