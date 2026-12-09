import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router";
import type { Entry } from "@/types/api";
import { useViewerUrl } from "./useViewerUrl";

/** Resultado de cargar la página siguiente del listado. */
export interface MoreEntries {
  entries: Entry[];
  hasNextPage: boolean;
}

interface FolderViewerOptions {
  /** Entradas ya cargadas, en el orden de la tabla. */
  entries: Entry[];
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  /** Error al cargar la página siguiente: se deja de buscar. */
  fetchNextPageFailed: boolean;
  loadMore: () => Promise<MoreEntries | null>;
}

export type ViewerStatus = "locating" | "found" | "missing";

/** Archivos que recorre el visor: ni carpetas ni enlaces no disponibles. */
export function isViewable(entry: Entry): boolean {
  return entry.kind === "file" && !entry.disabled;
}

/**
 * Visor de una carpeta: archivo abierto según `?ver`, posición y
 * anterior/siguiente sobre los archivos en el orden de la tabla. El listado va
 * por páginas (cursor): se usan las ya cargadas y se piden más si el archivo
 * abierto aún no ha llegado o si se avanza más allá de lo cargado.
 */
export function useFolderViewer({
  entries,
  hasNextPage,
  isFetchingNextPage,
  fetchNextPageFailed,
  loadMore,
}: FolderViewerOptions) {
  const url = useViewerUrl();
  const { name, show } = url;
  const files = useMemo(() => entries.filter(isViewable), [entries]);
  const index = name === null ? -1 : files.findIndex((file) => file.name === name);
  const entry = files[index] ?? null;
  const canLoadMore = hasNextPage && !fetchNextPageFailed;
  const [navigating, setNavigating] = useState(false);

  // Carpeta y archivo que se están viendo; `null` al desmontar. Una navegación
  // que espera páginas nuevas solo se aplica si siguen siendo los mismos al
  // llegar: si entretanto se cerró el visor o se cambió de carpeta o de
  // archivo, se descarta.
  const { pathname } = useLocation();
  const viewing = name === null ? null : JSON.stringify([pathname, name]);
  const current = useRef<string | null>(viewing);
  useLayoutEffect(() => {
    current.current = viewing;
    return () => {
      current.current = null;
    };
  }, [viewing]);

  // Enlace directo a un archivo de una página aún no cargada: se piden más.
  const locating = name !== null && entry === null && canLoadMore;
  useEffect(() => {
    if (locating && !isFetchingNextPage) void loadMore();
  }, [locating, isFetchingNextPage, loadMore]);

  const status: ViewerStatus = entry ? "found" : locating ? "locating" : "missing";

  const previous = index > 0 ? files[index - 1] : undefined;
  const goPrevious = useCallback(() => {
    if (previous) show(previous.name);
  }, [previous, show]);

  const following = index >= 0 ? files[index + 1] : undefined;
  const hasNext = following !== undefined || (index >= 0 && canLoadMore);
  const goNext = useCallback(async () => {
    if (following) {
      show(following.name);
      return;
    }
    if (!entry || !canLoadMore || viewing === null) return;
    const started = viewing;
    setNavigating(true);
    try {
      let more = true;
      while (more) {
        const result = await loadMore();
        if (!result || current.current !== started) break;
        more = result.hasNextPage;
        const list = result.entries.filter(isViewable);
        const next = list[list.findIndex((file) => file.name === entry.name) + 1];
        if (next) {
          show(next.name);
          break;
        }
      }
    } finally {
      setNavigating(false);
    }
  }, [following, entry, canLoadMore, viewing, loadMore, show]);

  return {
    name,
    entry,
    status,
    /** Posición (desde 1) entre los archivos cargados; `more` si quedan páginas. */
    position: entry ? { index: index + 1, count: files.length, more: canLoadMore } : null,
    onPrevious: previous ? goPrevious : undefined,
    onNext: hasNext && !navigating ? () => void goNext() : undefined,
    navigating,
    open: url.open,
    close: url.close,
  };
}
