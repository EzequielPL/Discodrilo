import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { useRemPx } from "@/lib/rootScale";
import type { Entry, SortKey, SortOrder } from "@/types/api";
import type { MenuPoint } from "./ContextMenu";
import { EntryGrid, headerPx, rowPx, TABLE_MIN_WIDTH } from "./EntryGrid";
import { cardLinePx, FolderCards, useCardColumns } from "./FolderCards";
import type { FolderViewMode } from "./folderView";
import { useEntryList, type Scrollers } from "./useEntryList";
import { useToastRoom } from "./useToastRoom";

/** Margen bajo la caja (el `p-6` de main) y alto mínimo de la caja, en rem. */
const BOTTOM_GAP_REM = 1.5;
const MIN_BOX_HEIGHT_REM = 18;
/** Carpetas a la vista antes de «Ver las N carpetas»; en tarjetas, dos líneas. */
const SHOWN_FOLDERS = 8;
const COMPACT_SHOWN_CARDS = 4;
/** Con la caja más baja que esto, en rem, más de dos líneas de tarjetas no dejan ver los archivos. */
const LOW_BOX_REM = 36;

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
 * Contenido de una carpeta: primero las carpetas y debajo la tabla de archivos, cada
 * uno en su sitio (ADR 0027 §109). La vista solo cambia las carpetas: en Lista, su
 * propia tabla; en Cuadrícula, tarjetas. En las dos se ven las primeras, y el resto
 * con «Ver las N carpetas» (§111); sin archivos debajo, todas (§120).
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
  const hasFolders = loadedFolders > 0;
  const cards = view === "cuadricula" && hasFolders;

  const [expanded, setExpanded] = useState(false);
  // Sin archivos debajo no hay nada a lo que dejar sitio (ADR 0027 §120).
  const foldable = total > folders;
  const folded = foldable && !expanded;
  const limit = cards && compact ? COMPACT_SHOWN_CARDS : SHOWN_FOLDERS;
  const collapsedCount = Math.min(limit, loadedFolders);
  // No se actúa sobre una carpeta que no se ve: si una plegada queda seleccionada
  // (Ctrl+A, reordenar) o tiene que recibir el foco, se despliegan.
  if (
    folded &&
    entries
      .slice(collapsedCount, loadedFolders)
      .some((entry) => selection.has(entry.path) || entry.path === focusPath)
  ) {
    setExpanded(true);
  }
  const shown = folded ? collapsedCount : loadedFolders;
  const shownFolders = useMemo(() => entries.slice(0, shown), [entries, shown]);
  const files = useMemo(() => entries.slice(loadedFolders), [entries, loadedFolders]);

  const cardsRef = useRef<HTMLDivElement>(null);
  const columns = useCardColumns(cardsRef, compact, rem, cards);

  const list = useEntryList({
    entries,
    layout: {
      cards: shown,
      columns: cards ? columns : 1,
      first: loadedFolders,
      end: entries.length,
    },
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
      const fit = (size: number) => Math.max(1, Math.floor(height / size));
      const rows = fit(rowPx(rem, compact));
      return { lines: cards ? fit(cardLinePx(rem)) : rows, rows };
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

  // Dos líneas de carpetas y el resto con su propio desplazamiento (ADR 0027 §151).
  const lowBox = !compact && folded && maxHeight !== undefined && maxHeight < LOW_BOX_REM * rem;
  const endRef = useRef<HTMLDivElement>(null);
  const room = useToastRoom({ box, endRef, compact, maxHeight });

  // Las carpetas van primero en las páginas: con ellas plegadas, se piden más hasta
  // que llegan archivos. `hasNextPage` ya es falso si una página ha fallado.
  const onlyFoldersLoaded = loadedFolders === entries.length;
  const filesPending = onlyFoldersLoaded && foldable;
  const loadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);
  useEffect(() => {
    if (filesPending && folded) loadMore();
  }, [filesPending, folded, loadMore]);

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

  const showTable = files.length > 0;
  const showFiles = showTable || (filesPending && (isFetchingNextPage || (hasNextPage && folded)));
  /** Lo común a las carpetas, en tarjetas o en tabla, y a la tabla de archivos. */
  const common = { selection, highlightPath, compact, rem, box, room, list, scrollers, onRowMenu };
  const table = {
    ...common,
    onSelectionChange,
    sort,
    order,
    onSort,
    isFetchingNextPage,
    fetchNextPage,
    onHeaderContextMenu: onFolderContextMenu,
  };
  const grid = showTable && (
    <EntryGrid
      {...table}
      label={hasFolders ? `Archivos de ${folderName}` : `Contenido de ${folderName}`}
      content="files"
      entries={files}
      first={loadedFolders}
      total={total - folders}
      hasNextPage={hasNextPage}
    />
  );
  const loading = (isFetchingNextPage || (showFiles && !showTable)) && (
    <p role="status" className={`py-3 text-sm text-muted ${hasFolders ? "" : "px-4"}`}>
      Cargando más elementos…
    </p>
  );
  const end = <div ref={endRef} aria-hidden="true" data-testid="hueco-avisos" style={{ height: room }} />;
  const hint = (
    <span id={disabledHintId} hidden>
      Enlace no disponible
    </span>
  );

  if (!hasFolders) {
    return (
      <div
        key="archivos"
        ref={attachRoot}
        onContextMenu={onContextMenu}
        className={`relative rounded-sm border border-line bg-surface ${compact ? "overflow-clip" : "@container overflow-auto scrollbar-quiet"}`}
        style={compact ? undefined : { maxHeight }}
      >
        {hint}
        {grid}
        {loading}
        {end}
      </div>
    );
  }

  return (
    <div
      key="secciones"
      ref={attachRoot}
      onContextMenu={onContextMenu}
      className={`relative ${compact ? "" : "@container flex-1 overflow-auto scrollbar-quiet"}`}
      style={compact ? undefined : { maxHeight }}
    >
      {hint}
      {/* Si la tabla de archivos no cabe, se desplaza a lo ancho; las carpetas, no. */}
      <section className="sticky left-0">
        <h2 className="mb-2 text-sm font-semibold text-muted">Carpetas</h2>
        {cards ? (
          <FolderCards
            {...common}
            label={`Carpetas de ${folderName}`}
            folders={shownFolders}
            total={folders}
            expanded={!folded}
            scrolls={lowBox && shown > 2 * columns}
            columns={columns}
            gridRef={cardsRef}
            loadMore={onlyFoldersLoaded ? loadMore : undefined}
          />
        ) : (
          <TableFrame compact={compact}>
            <EntryGrid
              {...table}
              label={`Carpetas de ${folderName}`}
              content="folders"
              entries={shownFolders}
              first={0}
              total={folders}
              hasNextPage={hasNextPage && onlyFoldersLoaded && !folded}
            />
          </TableFrame>
        )}
        {foldable && folders > limit && (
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
            <div className={compact ? "" : TABLE_MIN_WIDTH}>
              <TableFrame compact={compact}>{grid}</TableFrame>
            </div>
          )}
        </section>
      )}
      {loading}
      {end}
    </div>
  );
}

/** Marco de una de las dos tablas, con su borde inferior siempre a la vista. */
function TableFrame({ compact, children }: { compact: boolean; children: ReactNode }) {
  return (
    <div>
      {/* `clip` y no `hidden`: la cabecera fija se pega a la caja de fuera. */}
      <div className="overflow-clip rounded-sm border border-line bg-surface">{children}</div>
      {!compact && <TableEdge />}
    </div>
  );
}

/**
 * Borde inferior de una tabla, pegado al fondo de la vista mientras quedan
 * filas por debajo: sin él, la caja parecía cortada (ADR 0027 §107). Al llegar al final
 * coincide con el de la tabla. La sombra, del color del fondo, tapa las esquinas.
 */
function TableEdge() {
  return (
    <div
      aria-hidden="true"
      data-testid="borde-tabla"
      className="pointer-events-none sticky bottom-0 z-10 -mt-3 h-3 overflow-hidden"
    >
      <div className="absolute inset-x-0 bottom-0 h-6 rounded-b-sm border border-t-0 border-line shadow-[0_0_0_0.75rem_var(--color-bg)]" />
    </div>
  );
}
