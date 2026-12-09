import { useCallback } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { explorerHref, parentPath, splitPath } from "@/features/explorer/paths";

/** Parámetro de la URL con el nombre del archivo abierto en el visor (ADR 0027 §7). */
export const VIEW_PARAM = "ver";

/** Marca en `history.state`: la entrada la añadió la interfaz al abrir el visor. */
interface ViewerState {
  viewer?: boolean;
}

/** URL de la carpeta que contiene `filePath` con ese archivo abierto en el visor. */
export function viewerHref(shareId: string, filePath: string): string {
  const name = splitPath(filePath).at(-1) ?? "";
  const search = new URLSearchParams({ [VIEW_PARAM]: name });
  return `${explorerHref(shareId, parentPath(filePath))}?${search.toString()}`;
}

/**
 * Estado del visor en la URL de la carpeta: abrir añade una entrada al
 * historial (Atrás cierra), anterior/siguiente la sustituye y cerrar vuelve
 * atrás si la abrió la interfaz o quita el parámetro si se llegó por enlace.
 */
export function useViewerUrl() {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const name = params.get(VIEW_PARAM);
  const state = location.state as ViewerState | null;
  const openedHere = state?.viewer === true;

  const withName = useCallback(
    (value: string | null) => {
      const next = new URLSearchParams(params);
      if (value === null) next.delete(VIEW_PARAM);
      else next.set(VIEW_PARAM, value);
      return next;
    },
    [params],
  );

  const open = useCallback(
    (value: string) => setParams(withName(value), { state: { viewer: true } }),
    [setParams, withName],
  );

  const show = useCallback(
    (value: string) => setParams(withName(value), { replace: true, state: location.state }),
    [setParams, withName, location.state],
  );

  const close = useCallback(() => {
    if (openedHere) navigate(-1);
    else setParams(withName(null), { replace: true });
  }, [openedHere, navigate, setParams, withName]);

  return { name, open, show, close };
}
