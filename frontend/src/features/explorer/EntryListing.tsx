import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
} from "react";
import { useRemPx } from "@/lib/rootScale";
import type { Entry, SortKey, SortOrder } from "@/types/api";
import type { MenuPoint } from "./ContextMenu";
import { EntryGrid, headerPx, rowPx } from "./EntryGrid";
import { cardLinePx, FolderCards, useCardColumns } from "./FolderCards";
import type { FolderViewMode } from "./folderView";
import { useEntryList, type Scrollers } from "./useEntryList";

/** Margen bajo la caja (el `p-6` de main) y alto mínimo de la caja, en rem. */
const BOTTOM_GAP_REM = 1.5;
const MIN_BOX_HEIGHT_REM = 18;
/** Carpetas a la vista antes de «Ver las N carpetas»: dos líneas. */
const SHOWN_FOLDERS = 8;
const COMPACT_SHOWN_FOLDERS = 4;

interface EntryListingProps {
  folderName: string;
  view: FolderViewMode;
  entries: Entry[];
  total: number;
  /** Carpetas del listado completo: van siempre las primeras. */
  folders: number;
  selection: ReadonlySet<string>;
  onSelectionChange: (next: Set<string>) => void;
  sort: SortKey;
  order: SortOrder;
  onSort: (key: SortKey) => void;
  onOpen: (entry: Entry) => void;
  compact: boolean;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  fetchNextPage: () => void;
  onKeyCommand?: (command: "rename" | "delete", focused: Entry) => void;
  onRowMenu?: (entry: Entry, button: HTMLElement) => void;
  onRowContextMenu?: (entry: Entry, offset: MenuPoint, row: HTMLElement) => void;
  /** Clic derecho en la cabecera de columnas o en un hueco (ADR 0027 §94). */
  onFolderContextMenu?: (event: MouseEvent<HTMLElement>) => void;
  focusPath?: string | null;
  onFocusHandled?: () => void;
  /** Elemento resaltado un momento sin seleccionarlo (móvil, tras crear o renombrar). */
  highlightPath?: string | null;
}

/**
 * Contenido de una carpeta. En Lista, una sola tabla con las carpetas primero. En
 * Cuadrícula, las carpetas en tarjetas (las primeras, y el resto con «Ver las N
 * carpetas») y debajo la tabla, solo con los archivos.
 *
 * Desplazamiento: en escritorio, una caja que se ajusta al contenido y, si no
 * cabe, ocupa el alto que queda en la ventana con su propio scroll (cabecera de
 * columnas fija, sin scroll de página); en móvil el listado se desplaza con la
 * página (un solo scroll).
 */
export function EntryListing({
  folderName,
  view,
  entries,
  total,
  folders,
  selection,
  onSelectionChange,
  sort,
  order,
  onSort,
  onOpen,
  compact,
  hasNextPage,
  isFetchingNextPage,
  fetchNextPage,
  onKeyCommand,
  onRowMenu,
  onRowContextMenu,
  onFolderContextMenu,
  focusPath = null,
  onFocusHandled,
  highlightPath = null,
}: EntryListingProps) {
  const rem = useRemPx();
  const rootRef = useRef<HTMLDivElement | null>(null);
  // Además en el estado: los virtualizadores de dentro se montan antes que la caja.
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const attachRoot = useCallback((node: HTMLDivElement | null) => {
    rootRef.current = node;
    setBox(node);
  }, []);
  const scrollers = useRef<Scrollers>({});
  const disabledHintId = useId();

  const firstFile = entries.findIndex((entry) => entry.kind !== "dir");
  const loadedFolders = firstFile < 0 ? entries.length : firstFile;
  const cards = view === "cuadricula" && loadedFolders > 0;

  const [expanded, setExpanded] = useState(false);
  const limit = compact ? COMPACT_SHOWN_FOLDERS : SHOWN_FOLDERS;
  const collapsedCount = Math.min(limit, loadedFolders);
  // No se actúa sobre una carpeta que no se ve: si una plegada queda seleccionada
  // (Ctrl+A, reordenar) o tiene que recibir el foco, se despliegan.
  if (
    cards &&
    !expanded &&
    entries
      .slice(collapsedCount, loadedFolders)
      .some((entry) => selection.has(entry.path) || entry.path === focusPath)
  ) {
    setExpanded(true);
  }
  const shown = !cards ? 0 : expanded ? loadedFolders : collapsedCount;
  const first = cards ? loadedFolders : 0;
  const rows = useMemo(() => (first > 0 ? entries.slice(first) : entries), [entries, first]);

  const cardsRef = useRef<HTMLDivElement>(null);
  const columns = useCardColumns(cardsRef, compact, rem, cards);

  const list = useEntryList({
    entries,
    layout: { cards: shown, columns, first, end: entries.length },
    selection,
    onSelectionChange,
    compact,
    onOpen,
    onKeyCommand,
    onRowContextMenu,
    focusPath,
    onFocusHandled,
    rootRef,
    scrollers,
    pageSize: () => {
      const height = compact
        ? window.innerHeight
        : (rootRef.current?.clientHeight ?? 0) - headerPx(rem);
      return {
        lines: Math.max(1, Math.floor(height / cardLinePx(rem))),
        rows: Math.max(1, Math.floor(height / rowPx(rem, compact))),
      };
    },
    disabledHintId,
  });

  const [maxHeight, setMaxHeight] = useState<number | undefined>(undefined);
  const [viewportHeight, setViewportHeight] = useState(() => window.innerHeight);

  useEffect(() => {
    const onResize = () => setViewportHeight(window.innerHeight);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Se mide tras cada render (sin dependencias a propósito): un aviso o una barra
  // que aparece encima desplaza la lista y llega siempre con un render del padre.
  // React descarta el estado si la medida no cambia, así que no hay bucle.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (compact || !root) return;
    const top = root.getBoundingClientRect().top + window.scrollY;
    setMaxHeight(
      Math.max(
        Math.round(MIN_BOX_HEIGHT_REM * rem),
        Math.floor(viewportHeight - top - BOTTOM_GAP_REM * rem),
      ),
    );
  });

  // Las carpetas van primero en las páginas: con ellas plegadas, se piden más hasta
  // que llegan archivos. `hasNextPage` ya es falso si una página ha fallado.
  const filesPending = cards && loadedFolders === entries.length && total > folders;
  const loadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);
  useEffect(() => {
    if (filesPending && !expanded) loadMore();
  }, [filesPending, expanded, loadMore]);

  const toggleRef = useRef<HTMLButtonElement>(null);
  function toggleExpanded() {
    if (!expanded) {
      setExpanded(true);
      // La primera de las que aparecen: para seguir desde ahí con el teclado.
      list.focusIndex(collapsedCount);
      return;
    }
    // Lo que se deja de ver se quita de la selección.
    const hidden = entries.slice(collapsedCount, loadedFolders);
    if (hidden.some((entry) => selection.has(entry.path))) {
      const next = new Set(selection);
      for (const { path } of hidden) next.delete(path);
      onSelectionChange(next);
    }
    setExpanded(false);
  }
  // Al plegar, lo de arriba encoge: el botón sigue a la vista.
  const wasExpanded = useRef(expanded);
  useEffect(() => {
    if (wasExpanded.current && !expanded) {
      toggleRef.current?.scrollIntoView?.({ block: "nearest" });
    }
    wasExpanded.current = expanded;
  }, [expanded]);

  /** Clic derecho fuera de tarjetas y filas: el menú de la carpeta abierta. */
  function onContextMenu(event: MouseEvent<HTMLElement>) {
    if (compact || event.defaultPrevented) return;
    if (event.target instanceof Element && event.target.closest("[data-index]")) return;
    onFolderContextMenu?.(event);
  }

  const showTable = rows.length > 0;
  const showFiles = showTable || (filesPending && (isFetchingNextPage || (hasNextPage && !expanded)));
  const grid = showTable && (
    <EntryGrid
      label={cards ? `Archivos de ${folderName}` : `Contenido de ${folderName}`}
      entries={rows}
      first={first}
      total={cards ? total - folders : total}
      selection={selection}
      onSelectionChange={onSelectionChange}
      highlightPath={highlightPath}
      sort={sort}
      order={order}
      onSort={onSort}
      compact={compact}
      rem={rem}
      box={box}
      list={list}
      scrollers={scrollers}
      hasNextPage={hasNextPage}
      isFetchingNextPage={isFetchingNextPage}
      fetchNextPage={fetchNextPage}
      onRowMenu={onRowMenu}
      onHeaderContextMenu={onFolderContextMenu}
    />
  );
  const loading = (isFetchingNextPage || (showFiles && !showTable)) && (
    <p role="status" className={`py-3 text-sm text-muted ${cards ? "" : "px-4"}`}>
      Cargando más elementos…
    </p>
  );
  const hint = (
    <span id={disabledHintId} hidden>
      Enlace no disponible
    </span>
  );

  if (!cards) {
    return (
      <div
        key="lista"
        ref={attachRoot}
        onContextMenu={onContextMenu}
        className={`relative rounded-lg border border-line bg-surface ${compact ? "" : "overflow-auto"}`}
        style={compact ? undefined : { maxHeight }}
      >
        {hint}
        {grid}
        {loading}
      </div>
    );
  }

  return (
    <div
      key="cuadricula"
      ref={attachRoot}
      onContextMenu={onContextMenu}
      className={`relative ${compact ? "" : "flex-1 overflow-auto"}`}
      style={compact ? undefined : { maxHeight }}
    >
      {hint}
      {/* En una ventana estrecha la tabla se desplaza a lo ancho; las tarjetas, no. */}
      <section className="sticky left-0">
        <h2 className="mb-2 text-sm font-semibold text-muted">Carpetas</h2>
        <FolderCards
          label={`Carpetas de ${folderName}`}
          folders={entries.slice(0, shown)}
          total={folders}
          expanded={expanded}
          selection={selection}
          highlightPath={highlightPath}
          compact={compact}
          columns={columns}
          rem={rem}
          box={box}
          gridRef={cardsRef}
          list={list}
          scrollers={scrollers}
          onRowMenu={onRowMenu}
          loadMore={loadedFolders === entries.length ? loadMore : undefined}
        />
        {folders > limit && (
          <button
            ref={toggleRef}
            type="button"
            aria-expanded={expanded}
            onClick={toggleExpanded}
            className="mt-2 min-h-11 rounded-sm px-1 text-sm font-medium text-accent outline-offset-[-2px] hover:underline sm:min-h-9"
          >
            {expanded ? "Ver menos" : `Ver las ${folders.toLocaleString("es-ES")} carpetas`}
          </button>
        )}
      </section>
      {showFiles && (
        <section className="mt-5">
          <h2 className="mb-2 text-sm font-semibold text-muted">Archivos</h2>
          {grid && (
            // `clip` y no `hidden`: la cabecera fija se pega a la caja de fuera.
            <div
              className={`overflow-clip rounded-lg border border-line bg-surface ${compact ? "" : "min-w-[41rem]"}`}
            >
              {grid}
            </div>
          )}
        </section>
      )}
      {loading}
    </div>
  );
}
