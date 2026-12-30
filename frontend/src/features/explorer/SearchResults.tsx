import { useQueries, type UseQueryResult } from "@tanstack/react-query";
import { SearchX } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { errorMessage, QueryError } from "@/components/ui/QueryState";
import { ShareIcon } from "@/features/shares/ShareIcon";
import type { Entry, SearchResult, Share } from "@/types/api";
import { dateText, kindLabel, sizeText } from "./describe";
import { EntryIcon } from "./EntryIcon";
import { matchRanges } from "./highlight";
import { folderText } from "./paths";
import { withoutRepeated } from "./searchDedupe";
import { searchQuery } from "./searchQuery";

const RESULT =
  "flex min-h-row w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm -outline-offset-2";
const RESULT_HOVER = "hover:bg-selection focus-visible:bg-selection";

/** Al buscar en varias carpetas, los que se ven de cada una: así la siguiente queda cerca. */
const SHOWN_PER_SHARE = 8;

interface SearchActions {
  onOpenFolder: (shareId: string, path: string) => void;
  /** Abre el archivo en el visor, dentro de su carpeta. */
  onOpenFile: (shareId: string, path: string) => void;
  /** Deja la búsqueda en una sola carpeta, para ver todos sus resultados. */
  onNarrow: (shareId: string) => void;
}

interface SearchResultsProps extends SearchActions {
  /** Carpetas en las que se busca: una o, fuera del explorador, todas. */
  shares: Share[];
  query: string;
  /** Carpeta abierta en el explorador, por la que se empieza; `""`, la raíz. */
  from: string;
}

function countText(count: number): string {
  return count === 1 ? "1 resultado." : `${count} resultados.`;
}

/**
 * Resultados de búsqueda por nombre dentro del buscador flotante (RF-10, ADR 0027
 * §93). Cada carpeta compartida es una búsqueda aparte, con sus límites: salen
 * según terminan y el fallo de una no oculta las demás. Lo que está en dos de ellas
 * (un disco y una carpeta de dentro) sale una sola vez. Al buscar en todas, delante van
 * las propias carpetas compartidas cuyo nombre coincide (§145).
 */
export function SearchResults({ shares, query, from, ...actions }: SearchResultsProps) {
  const searches = useQueries({
    queries: shares.map((share) => searchQuery(share.id, query, from)),
  });
  const only = shares.length === 1 ? shares[0] : undefined;
  const matching = only ? [] : shares.filter(({ name }) => matchRanges(name, query).length > 0);
  const searching = searches.some((search) => search.isFetching);
  const failed = searches.filter((search) => search.isError);
  const allFailed = failed.length === searches.length;
  const results = withoutRepeated(
    shares.map((share, index) => ({ share, results: searches[index]?.data?.results })),
    matching,
  );
  const count = results.reduce((sum, list) => sum + list.length, matching.length);
  const empty = !searching && !allFailed && count === 0;
  let where = "en ninguna carpeta";
  if (only) where = `en ${only.name}`;
  else if (failed.length > 0) where = "en las demás carpetas";
  // Sin acabar de mirar no se puede decir que no haya nada (§155).
  const unfinished = searches.some((search) => search.data?.limit_reason === "timeout");
  const emptyText = unfinished
    ? `«${query}» no ha aparecido todavía`
    : `No hay resultados para «${query}» ${where}`;

  let status = "";
  if (searching) status = "Buscando…";
  else if (empty) status = `${emptyText}.`;
  else if (!allFailed) status = countText(count);

  return (
    <section
      aria-label={`Resultados de búsqueda en ${only ? only.name : "todas las carpetas"}`}
      className="flex flex-col gap-2"
    >
      {/* Sin resultados, el aviso lo anuncia y el estado vacío lo muestra. */}
      <p
        role="status"
        aria-live="polite"
        className={empty ? "sr-only" : "px-3 text-xs text-muted"}
      >
        {status}
      </p>
      {matching.length > 0 && (
        <MatchingShares shares={matching} query={query} onOpenFolder={actions.onOpenFolder} />
      )}
      {allFailed && !searching ? (
        <QueryError
          error={failed[0]?.error}
          onRetry={() => failed.forEach((search) => void search.refetch())}
        />
      ) : (
        shares.map((share, index) => (
          <ShareResults
            key={share.id}
            share={share}
            query={query}
            search={searches[index]!}
            own={results[index]!}
            grouped={!only}
            noneFound={empty}
            {...actions}
          />
        ))
      )}
      {empty && (
        <EmptyState
          icon={SearchX}
          title={emptyText}
          description={
            unfinished
              ? `No dio tiempo a mirar ${only ? `todo ${only.name}` : "todas las carpetas"}. Abre la carpeta donde creas que está y busca desde ahí.`
              : "La búsqueda es por nombre, en todas las subcarpetas, sin distinguir mayúsculas ni acentos."
          }
          className="border-none! bg-transparent! py-4! sm:pb-8!"
        />
      )}
    </section>
  );
}

function MatchingShares({
  shares,
  query,
  onOpenFolder,
}: Pick<SearchResultsProps, "shares" | "query" | "onOpenFolder">) {
  const titleId = useId();
  return (
    <div className="flex flex-col gap-1">
      <h2 id={titleId} className="px-3 pt-2 text-sm font-semibold">
        Carpetas compartidas
      </h2>
      <ul aria-labelledby={titleId}>
        {shares.map((share) => (
          <li key={share.id}>
            <button
              type="button"
              data-search-item
              onClick={() => onOpenFolder(share.id, "")}
              className={`${RESULT} ${RESULT_HOVER}`}
            >
              <ShareIcon kind={share.kind} className="size-5" />
              <span className="truncate font-medium" title={share.name}>
                <Highlighted text={share.name} query={query} />
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

interface ShareResultsProps extends SearchActions {
  share: Share;
  query: string;
  search: UseQueryResult<SearchResult>;
  /** Los suyos, sin los que ya salen en otra compartida de dentro. */
  own: Entry[];
  /** Es una de varias: con su nombre encima y solo los primeros resultados. */
  grouped: boolean;
  /** No ha aparecido nada en ninguna: el estado vacío ya dice si faltó tiempo. */
  noneFound: boolean;
}

/**
 * Resultados de una carpeta compartida. Los anteriores siguen a la vista, atenuados,
 * hasta que llegan los nuevos: así el buscador no cambia de alto con cada letra.
 */
function ShareResults({
  share,
  query,
  search,
  own,
  grouped,
  noneFound,
  onOpenFolder,
  onOpenFile,
  onNarrow,
}: ShareResultsProps) {
  const titleId = useId();
  const last = useRef<{ data: SearchResult; own: Entry[] } | null>(null);
  const current = search.data ? { data: search.data, own } : null;
  useEffect(() => {
    if (current) last.current = current;
  });
  const seen = current ?? (search.isPending ? last.current : null);
  const stale = seen !== current;
  const results = seen?.own ?? [];
  const shown = grouped ? results.slice(0, SHOWN_PER_SHARE) : results;
  const cut = shown.length < results.length;
  // Con solo una parte a la vista, el límite se avisa al verlos todos.
  const limit = cut || noneFound ? null : (seen?.data.limit_reason ?? null);

  function open(entry: Entry) {
    if (entry.disabled) return;
    if (entry.kind === "dir") onOpenFolder(share.id, entry.path);
    else if (entry.kind === "file") onOpenFile(share.id, entry.path);
  }

  if (!search.isError && results.length === 0 && !limit) return null;
  return (
    <div className="flex flex-col gap-1">
      {grouped && (
        <h2 id={titleId} title={share.name} className="flex items-center gap-2 px-3 pt-2 text-sm font-semibold">
          <ShareIcon kind={share.kind} className="size-4" />
          <span className="truncate">{share.name}</span>
        </h2>
      )}
      {search.isError && (
        <div className="flex flex-wrap items-center gap-2 px-3">
          <Alert tone="error" className="min-w-0 flex-1">
            No se pudo buscar en {share.name}. {errorMessage(search.error)}
          </Alert>
          <Button
            variant="secondary"
            aria-label={`Reintentar en ${share.name}`}
            onClick={() => void search.refetch()}
          >
            Reintentar
          </Button>
        </div>
      )}
      {limit && <LimitNotice reason={limit} />}
      {shown.length > 0 && (
        <ul
          aria-label={grouped ? undefined : "Resultados"}
          aria-labelledby={grouped ? titleId : undefined}
          className={`transition-opacity duration-150 ${stale ? "opacity-60" : ""}`}
        >
          {shown.map((entry) => (
            <li key={entry.path}>
              <button
                type="button"
                data-search-item={stale ? undefined : ""}
                onClick={() => open(entry)}
                aria-disabled={entry.disabled || undefined}
                title={entry.disabled ? "Enlace no disponible" : undefined}
                className={`${RESULT} ${
                  entry.disabled ? "opacity-50" : RESULT_HOVER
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
                    {folderText(share.name, entry.path)}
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
      {cut && !stale && (
        <button
          type="button"
          data-search-item
          onClick={() => onNarrow(share.id)}
          className="inline-flex min-h-11 max-w-full items-center self-start rounded-full px-3 text-left text-sm font-medium text-accent -outline-offset-2 hover:bg-selection sm:min-h-9"
        >
          <span className="truncate">
            {/* Los que se verán allí: también los que aquí salen en otra. */}
            {`Ver los ${seen?.data.limit_reason === "count" ? "primeros " : ""}${seen?.data.results.length} de ${share.name}`}
          </span>
        </button>
      )}
    </div>
  );
}

function LimitNotice({ reason }: { reason: NonNullable<SearchResult["limit_reason"]> }) {
  return (
    <Alert tone="warning">
      {reason === "count"
        ? "Se muestran los primeros 200 resultados. Afina la búsqueda para ver el resto."
        : "No dio tiempo a mirar todas las carpetas. Si falta algo, abre una carpeta más cercana y busca desde ahí."}
    </Alert>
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
