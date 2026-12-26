import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api";
import type { AdminShare } from "@/types/api";

/** Una carpeta de un disco ("" = el disco entero). */
export interface Place {
  mount: string;
  path: string;
}

/** Discos montados, con su espacio y qué se comparte de ellos. Solo admin. */
export function useDisks({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: ["admin", "disks"], queryFn: api.disks, enabled });
}

/** Subcarpetas de `place`; sin carpeta (la lista de discos), no pide nada. */
export function useFolders(place: Place | null) {
  return useQuery({
    queryKey: ["admin", "folders", place?.mount, place?.path],
    queryFn: ({ signal }) => api.folders(place!.mount, place!.path, signal),
    enabled: place !== null,
  });
}

/** Lo que cambia al añadir o quitar una carpeta: Inicio, menú, permisos, discos y papelera. */
function useRefreshShares() {
  const queryClient = useQueryClient();
  return () => {
    for (const queryKey of [["shares"], ["admin"], ["trash"]]) {
      void queryClient.invalidateQueries({ queryKey });
    }
  };
}

/** Añade una carpeta o vuelve a abrir una que no estaba disponible. */
export function useAddShare(onAdded: (share: AdminShare) => void) {
  const refresh = useRefreshShares();
  return useMutation({
    mutationFn: ({ mount, path }: Place) => api.addShare(mount, path),
    onSuccess: onAdded,
    // También si falla: la carpeta o el disco ya no están como se veían.
    onSettled: refresh,
  });
}

export function useRemoveShare(onRemoved: (share: AdminShare) => void) {
  const queryClient = useQueryClient();
  const refresh = useRefreshShares();
  return useMutation({
    mutationFn: async (share: AdminShare) => {
      try {
        await api.removeShare(share.id);
      } catch (error) {
        // Ya la había quitado otro: es lo que se quería.
        if (!(error instanceof ApiError && error.status === 404)) throw error;
      }
    },
    onSuccess: (_, share) => {
      // Que volver a un enlace suyo no muestre un listado guardado.
      for (const scope of ["entries", "folder-picker", "search"]) {
        queryClient.removeQueries({ queryKey: [scope, share.id] });
      }
      onRemoved(share);
    },
    onSettled: refresh,
  });
}
