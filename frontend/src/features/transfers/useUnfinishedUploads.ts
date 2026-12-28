import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { api } from "@/lib/api";
import type { UnfinishedUpload } from "@/types/api";
import type { UploadItem } from "./state";
import { unfinishedUploadsKey, uploadHistoryKey } from "./UploadsProvider";

/** Cada cuánto se mira el avance de lo que se sube desde otro sitio. */
const ACTIVE_REFRESH_MS = 3000;
/** Y, sin nada en marcha, si ha empezado algo en otro sitio. */
const IDLE_REFRESH_MS = 20_000;

/**
 * Si la subida ya sale en la lista de esta pestaña. Se compara también el destino porque
 * el id no se conoce hasta que el servidor responde; no puede haber dos hacia el mismo.
 */
function isListed(upload: UnfinishedUpload, items: UploadItem[]): boolean {
  return items.some(
    (item) =>
      item.uploadId === upload.id ||
      (item.shareId === upload.share_id &&
        item.path === upload.path &&
        item.status !== "completed" &&
        item.status !== "error"),
  );
}

/**
 * Subidas propias sin terminar que no lleva esta pestaña (ADR 0027 §108): las que se
 * envían ahora desde otra pestaña o dispositivo y las que quedaron a medias.
 */
export function useUnfinishedUploads(items: UploadItem[]) {
  const queryClient = useQueryClient();
  const elsewhere = (uploads: UnfinishedUpload[] | undefined) =>
    uploads?.filter((upload) => !isListed(upload, items)) ?? [];
  const query = useQuery({
    queryKey: unfinishedUploadsKey,
    queryFn: ({ signal }) => api.unfinishedUploads(signal),
    refetchInterval: ({ state }) =>
      elsewhere(state.data?.uploads).some((upload) => upload.active)
        ? ACTIVE_REFRESH_MS
        : IDLE_REFRESH_MS,
  });
  const uploads = elsewhere(query.data?.uploads);
  const active = uploads.filter((upload) => upload.active);

  // Al terminar en el otro sitio, la subida pasa de aquí al historial.
  const activeCount = useRef(0);
  useEffect(() => {
    if (active.length < activeCount.current) {
      void queryClient.invalidateQueries({ queryKey: uploadHistoryKey });
    }
    activeCount.current = active.length;
  }, [active.length, queryClient]);

  return {
    /** Hasta entonces no se sabe si hay algo en curso en otro sitio. */
    loaded: query.data !== undefined,
    active,
    halfway: uploads.filter((upload) => !upload.active),
    /** Solo si no hay nada que mostrar: un fallo al refrescar deja la lista anterior. */
    error: query.isError && !query.data ? query.error : null,
    retry: () => void query.refetch(),
  };
}
