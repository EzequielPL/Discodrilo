import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, archiveUrl, checkDownload, downloadUrl, isApiError } from "@/lib/api";
import type { Entry } from "@/types/api";
import { startDownload } from "./download";

/** Descarga en ZIP de una carpeta de cualquier share, con el mismo flujo en dos pasos. */
export function useFolderDownload(onError: (error: Error) => void) {
  return useMutation({
    mutationFn: ({ shareId, path }: { shareId: string; path: string }) =>
      api.prepareArchive(shareId, [path]),
    onSuccess: (ticket, { shareId }) => startDownload(archiveUrl(shareId, ticket.archive_id)),
    onError,
  });
}

/**
 * Descargas del explorador (RF-6). Un archivo suelto va al enlace de descarga tras
 * comprobar que sigue ahí (ADR 0027 §158); carpetas o varios elementos siguen el flujo
 * ZIP en dos pasos (ADR 0019): POST con CSRF que devuelve un id y descarga nativa de ese
 * id. `onFileError` recibe el motivo si un archivo suelto no se puede descargar.
 */
export function useDownloads(shareId: string, onFileError: (error: Error) => void) {
  const queryClient = useQueryClient();
  const file = useMutation({
    mutationFn: (path: string) => checkDownload(shareId, path),
    onSuccess: (_, path) => startDownload(downloadUrl(shareId, path)),
    onError: (error) => {
      // Ya no está o ya no se puede ver: el listado estaba anticuado.
      if (isApiError(error, "NOT_FOUND")) {
        void queryClient.invalidateQueries({ queryKey: ["entries", shareId] });
      } else if (isApiError(error, "FORBIDDEN")) {
        void queryClient.invalidateQueries({ queryKey: ["shares"] });
      }
      // La sesión caducada ya lleva a iniciar sesión, con su propio aviso.
      if (!isApiError(error, "UNAUTHENTICATED")) onFileError(error);
    },
  });
  const archive = useMutation({
    mutationFn: (paths: string[]) => api.prepareArchive(shareId, paths),
    onSuccess: (ticket) => startDownload(archiveUrl(shareId, ticket.archive_id)),
  });

  return {
    downloadFile: (path: string) => file.mutate(path),
    downloadEntries: (entries: Entry[]) => {
      const usable = entries.filter((entry) => !entry.disabled);
      if (usable.length === 0) return;
      const [only] = usable;
      if (usable.length === 1 && only?.kind === "file") {
        archive.reset();
        file.mutate(only.path);
      } else {
        archive.mutate(usable.map((entry) => entry.path));
      }
    },
    downloadFolder: (path: string) => archive.mutate([path]),
    file,
    archive,
  };
}
