import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useLocation, useMatch } from "react-router";
import { pathFromPathname } from "@/features/explorer/paths";
import { api } from "@/lib/api";
import { OpenSearchContext } from "./context";
import { SearchPanel } from "./SearchPanel";

/**
 * Buscador flotante de toda la aplicación (ADR 0027 §93): se abre con la lupa o
 * con Ctrl+F (⌘F en Mac). Con un diálogo, el visor o el propio buscador abiertos,
 * Ctrl+F queda para el navegador (p. ej. buscar dentro de un PDF).
 */
export function SearchProvider({ children }: { children: ReactNode }) {
  const shares = useQuery({ queryKey: ["shares"], queryFn: api.shares });
  const list = shares.data?.shares ?? [];
  const available = list.length > 0;
  const currentId = useMatch("/s/:shareId/*")?.params.shareId;
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const openSearch = useCallback(() => setOpen(true), []);

  useEffect(() => {
    if (!available) return;
    function onKeyDown(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== "f" || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      openSearch();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [available, openSearch]);

  return (
    <OpenSearchContext.Provider value={available ? openSearch : null}>
      {children}
      {open && available && (
        <SearchPanel
          shares={list}
          current={list.find((share) => share.id === currentId)}
          folder={pathFromPathname(pathname)}
          onClose={() => setOpen(false)}
        />
      )}
    </OpenSearchContext.Provider>
  );
}
