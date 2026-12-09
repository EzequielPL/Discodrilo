import { useQuery } from "@tanstack/react-query";
import { Alert } from "@/components/ui/Alert";
import { QueryError } from "@/components/ui/QueryState";
import { api } from "@/lib/api";
import type { Entry } from "@/types/api";
import { dateText, kindLabel, sizeText } from "./describe";
import { EntryIcon } from "./EntryIcon";

interface SearchResultsProps {
  shareId: string;
  shareName: string;
  query: string;
  onOpenFolder: (path: string) => void;
  /** Abre el archivo en el visor, dentro de su carpeta. */
  onOpenFile: (path: string) => void;
}

function statusText(searching: boolean, count: number | null, query: string): string {
  if (searching) return "Buscando…";
  if (count === null) return "";
  if (count === 0) return `Sin resultados para «${query}».`;
  return count === 1 ? "1 resultado." : `${count} resultados.`;
}

/**
 * Resultados de búsqueda por nombre en el share actual (RF-10). Cambiar la
 * consulta cancela la petición anterior: Query aborta la señal de la consulta
 * que deja de observarse y `request` la pasa a fetch.
 */
export function SearchResults({
  shareId,
  shareName,
  query,
  onOpenFolder,
  onOpenFile,
}: SearchResultsProps) {
  const search = useQuery({
    queryKey: ["search", shareId, query],
    queryFn: ({ signal }) => api.search(shareId, query, signal),
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });

  const results = search.data?.results ?? null;

  function open(entry: Entry) {
    if (entry.disabled) return;
    if (entry.kind === "dir") onOpenFolder(entry.path);
    else if (entry.kind === "file") onOpenFile(entry.path);
  }

  return (
    <section aria-label={`Resultados de búsqueda en ${shareName}`} className="flex flex-col gap-3">
      <p role="status" aria-live="polite" className="text-sm text-muted">
        {statusText(search.isFetching, search.isFetching ? null : (results?.length ?? null), query)}
      </p>
      {search.isError && (
        <QueryError error={search.error} onRetry={() => void search.refetch()} />
      )}
      {search.data?.truncated && search.data.limit_reason === "count" && (
        <Alert tone="warning">
          Se muestran los primeros 200 resultados. Afina la búsqueda para ver el resto.
        </Alert>
      )}
      {search.data?.truncated && search.data.limit_reason === "timeout" && (
        <Alert tone="warning">
          La búsqueda se detuvo a los 10 s. Puede haber más resultados; afina la búsqueda.
        </Alert>
      )}
      {results && results.length > 0 && (
        <ul
          aria-label="Resultados"
          className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface"
        >
          {results.map((entry) => (
            <li key={entry.path}>
              <button
                type="button"
                onClick={() => open(entry)}
                aria-disabled={entry.disabled || undefined}
                title={entry.disabled ? "Enlace no disponible" : undefined}
                className={`flex min-h-row w-full items-center gap-3 px-4 py-2 text-left text-sm ${
                  entry.disabled ? "cursor-not-allowed opacity-50" : "hover:bg-selection"
                }`}
              >
                <EntryIcon entry={entry} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{entry.name}</span>
                  <span className="block truncate text-xs text-muted">/{entry.path}</span>
                </span>
                <span className="hidden shrink-0 text-xs text-muted sm:block">
                  {entry.kind === "dir" || entry.disabled
                    ? kindLabel(entry)
                    : `${sizeText(entry)} · ${dateText(entry)}`}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
