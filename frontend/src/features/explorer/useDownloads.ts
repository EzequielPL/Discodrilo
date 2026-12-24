import { useMutation } from "@tanstack/react-query";
import { api, archiveUrl, downloadUrl } from "@/lib/api";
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
 * Descargas del explorador (RF-6). Un archivo suelto va directo al enlace de
 * descarga; carpetas o varios elementos siguen el flujo ZIP en dos pasos
 * (ADR 0019): POST con CSRF que devuelve un id y descarga nativa de ese id.
 */
export function useDownloads(shareId: string) {
  const archive = useMutation({
    mutationFn: (paths: string[]) => api.prepareArchive(shareId, paths),
    onSuccess: (ticket) => startDownload(archiveUrl(shareId, ticket.archive_id)),
  });

  return {
    downloadFile: (path: string) => startDownload(downloadUrl(shareId, path)),
    downloadEntries: (entries: Entry[]) => {
      const usable = entries.filter((entry) => !entry.disabled);
      if (usable.length === 0) return;
      const [only] = usable;
      if (usable.length === 1 && only?.kind === "file") {
        archive.reset();
        startDownload(downloadUrl(shareId, only.path));
      } else {
        archive.mutate(usable.map((entry) => entry.path));
      }
    },
    downloadFolder: (path: string) => archive.mutate([path]),
    archive,
  };
}
