import { useQuery } from "@tanstack/react-query";
import { SearchX } from "lucide-react";
import { Alert } from "@/components/ui/Alert";
import { EmptyState } from "@/components/ui/EmptyState";
import { QueryError } from "@/components/ui/QueryState";
import { api } from "@/lib/api";
import type { Entry } from "@/types/api";
import { dateText, kindLabel, sizeText } from "./describe";
import { EntryIcon } from "./EntryIcon";
import { matchRanges } from "./highlight";
import { folderText } from "./paths";

interface SearchResultsProps {
  shareId: string;
  shareName: string;
  query: string;
  onOpenFolder: (path: string) => void;
  /** Abre el archivo en el visor, dentro de su carpeta. */
  onOpenFile: (path: string) => void;
}

function statusText(
  searching: boolean,
  count: number | null,
  query: string,
  shareName: string,
): string {
  if (searching) return "Buscando…";
  if (count === null) return "";
  if (count === 0) return `No hay resultados para «${query}» en ${shareName}.`;
  return count === 1 ? "1 resultado." : `${count} resultados.`;
}

/**
 * Resultados de búsqueda por nombre en un share (RF-10), dentro del buscador
 * flotante (ADR 0027 §93). Cambiar la consulta cancela la petición anterior: Query
 * aborta la señal de la consulta que deja de observarse y `request` la pasa a fetch.
 * Los resultados anteriores siguen a la vista, atenuados, hasta que llegan los
 * nuevos: así el buscador no cambia de alto con cada letra.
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
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === shareId ? previous : undefined,
  });
  const stale = search.isPlaceholderData;

  const results = search.data?.results ?? null;
  const count = search.isFetching ? null : (results?.length ?? null);

  function open(entry: Entry) {
    if (entry.disabled) return;
    if (entry.kind === "dir") onOpenFolder(entry.path);
    else if (entry.kind === "file") onOpenFile(entry.path);
  }

  return (
    <section aria-label={`Resultados de búsqueda en ${shareName}`} className="flex flex-col gap-2">
      {/* Sin resultados, el aviso lo anuncia y el estado vacío lo muestra. */}
      <p
        role="status"
        aria-live="polite"
        className={count === 0 ? "sr-only" : "px-3 text-xs text-muted"}
      >
        {statusText(search.isFetching, count, query, shareName)}
      </p>
      {count === 0 && !search.isError && (
        <EmptyState
          icon={SearchX}
          title={`No hay resultados para «${query}» en ${shareName}`}
          description="La búsqueda es por nombre, en todas las subcarpetas, sin distinguir mayúsculas ni acentos."
          className="border-none! bg-transparent! py-4! sm:pb-8!"
        />
      )}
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
          className={`transition-opacity duration-150 ${stale ? "opacity-60" : ""}`}
        >
          {results.map((entry) => (
            <li key={entry.path}>
              <button
                type="button"
                data-search-item={stale ? undefined : ""}
                onClick={() => open(entry)}
                aria-disabled={entry.disabled || undefined}
                title={entry.disabled ? "Enlace no disponible" : undefined}
                className={`flex min-h-row w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm -outline-offset-2! ${
                  entry.disabled ? "cursor-not-allowed opacity-50" : "hover:bg-selection focus-visible:bg-selection"
                }`}
              >
                <EntryIcon entry={entry} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">
                    <Highlighted text={entry.name} query={query} />
                  </span>
                  {/* Carpeta que lo contiene (ADR 0027 §39); la ruta completa, en `title`. */}
                  <span className="block truncate text-xs text-muted" title={`/${entry.path}`}>
                    <span className="sr-only">en </span>
                    {folderText(shareName, entry.path)}
                  </span>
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

/**
 * Nombre con la parte que coincide con la consulta en `<mark>` (ADR 0027 §49):
 * fondo acento suave y texto `fg`. Se construye con nodos, sin HTML crudo.
 */
export function Highlighted({ text, query }: { text: string; query: string }) {
  const ranges = matchRanges(text, query);
  if (ranges.length === 0) return <>{text}</>;
  const parts = [];
  let cursor = 0;
  for (const [start, end] of ranges) {
    if (start > cursor) parts.push(text.slice(cursor, start));
    parts.push(
      // `display: inline` explícito: algunos cálculos del nombre accesible (jsdom)
      // separan con un espacio lo que no consta como en línea («inform e»).
      <mark key={start} style={{ display: "inline" }} className="rounded-xs bg-accent/30 text-fg">
        {text.slice(start, end)}
      </mark>,
    );
    cursor = end;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return <>{parts}</>;
}
