import { useState } from "react";
import { fold } from "@/features/explorer/highlight";

export interface PastSearch {
  /** `null`: en todas las carpetas. */
  shareId: string | null;
  query: string;
}

const MAX_ENTRIES = 20;

function isPastSearch(item: unknown): item is PastSearch {
  if (typeof item !== "object" || item === null) return false;
  const { shareId, query } = item as Partial<PastSearch>;
  return (typeof shareId === "string" || shareId === null) && typeof query === "string";
}

function read(key: string): PastSearch[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(stored) ? stored.filter(isPastSearch) : [];
  } catch {
    // Almacenamiento bloqueado o contenido ilegible: sin historial.
    return [];
  }
}

/** Misma búsqueda: el backend tampoco distingue mayúsculas ni acentos (RF-10). */
function same(a: PastSearch, b: PastSearch): boolean {
  return a.shareId === b.shareId && fold(a.query) === fold(b.query);
}

/**
 * Búsquedas recientes, de la más nueva a la más antigua. Se guardan solo en este
 * navegador y por usuario, sin pasar por el servidor (ADR 0027 §93). La carpeta va
 * por id: el nombre sale de las carpetas a las que el usuario tiene acceso ahora.
 */
export function useSearchHistory(userId: string) {
  const key = `discodrilo:busquedas:${userId}`;
  const [items, setItems] = useState(() => read(key));

  /** Parte de lo guardado, no del estado: otra pestaña puede haber añadido algo. */
  function update(change: (stored: PastSearch[]) => PastSearch[]) {
    const next = change(read(key));
    setItems(next);
    try {
      if (next.length > 0) localStorage.setItem(key, JSON.stringify(next));
      else localStorage.removeItem(key);
    } catch {
      // Sin almacenamiento solo dura mientras el buscador está abierto.
    }
  }

  return {
    items,
    add: (search: PastSearch) =>
      update((stored) =>
        [search, ...stored.filter((item) => !same(item, search))].slice(0, MAX_ENTRIES),
      ),
    remove: (search: PastSearch) =>
      update((stored) => stored.filter((item) => !same(item, search))),
    /** Borra las de una carpeta o, sin indicarla, el historial entero. */
    clear: (shareId?: string) =>
      update((stored) => (shareId ? stored.filter((item) => item.shareId !== shareId) : [])),
  };
}
