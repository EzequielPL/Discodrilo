import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Search, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate, useParams } from "react-router";
import { useHeaderSlot } from "@/app/headerSlot";
import { Alert } from "@/components/ui/Alert";
import { errorMessage } from "@/components/ui/QueryState";
import { useToast } from "@/components/ui/Toast";
import { useCurrentUser } from "@/features/auth/session";
import { PermissionBadge } from "@/features/shares/PermissionBadge";
import { DropOverlay } from "@/features/transfers/DropOverlay";
import { useUploadPanelSpace } from "@/features/transfers/panelSpace";
import { UploadMenu } from "@/features/transfers/UploadMenu";
import { useUploads } from "@/features/transfers/UploadsProvider";
import { useUploadFlow } from "@/features/transfers/useUploadFlow";
import { useFolderViewer, type MoreEntries } from "@/features/viewer/useFolderViewer";
import { viewerHref } from "@/features/viewer/useViewerUrl";
import { Viewer } from "@/features/viewer/Viewer";
import { api } from "@/lib/api";
import { useDocumentTitle } from "@/lib/useDocumentTitle";
import { BATCH_LIMIT_MESSAGE, MAX_BATCH_PATHS } from "@/lib/validation";
import type { Entry, Share, SortKey, SortOrder } from "@/types/api";
import { countText } from "./BatchSummary";
import { Breadcrumbs } from "./Breadcrumbs";
import { ContextMenu, type MenuPoint } from "./ContextMenu";
import { DeleteDialog } from "./DeleteDialog";
import { EntryGrid } from "./EntryGrid";
import { EntryMenu, type EntryAction } from "./EntryMenu";
import { MoveDialog } from "./MoveDialog";
import { NameDialog } from "./NameDialog";
import { EmptyFolder, ExplorerError, ListingSkeleton } from "./ExplorerStates";
import { useCompactLayout, useDebouncedValue } from "./hooks";
import { arrivalFocus, explorerHref, pathFromPathname, splitPath, type Arrival } from "./paths";
import { SearchResults } from "./SearchResults";
import { SelectionBar, Toolbar, type EditHandlers } from "./Toolbar";
import { useDownloads } from "./useDownloads";

const SEARCH_DELAY_MS = 300;

/** `/s/:shareId/*`: la ruta dentro del share sale del pathname, segmento a segmento. */
export function ExplorerRoute() {
  const { shareId = "" } = useParams();
  const location = useLocation();
  const path = pathFromPathname(location.pathname);
  // Cambiar de share reinicia búsqueda y orden.
  return <ExplorerPage key={shareId} shareId={shareId} path={path} />;
}

const SORT_LABELS: Record<SortKey, string> = {
  name: "Nombre",
  kind: "Tipo",
  size: "Tamaño",
  modified: "Modificado",
};

function ExplorerPage({ shareId, path }: { shareId: string; path: string }) {
  const navigate = useNavigate();
  const compact = useCompactLayout();
  const headerSlot = useHeaderSlot();
  const shares = useQuery({ queryKey: ["shares"], queryFn: api.shares });
  const share = shares.data?.shares.find((item) => item.id === shareId);
  const shareName = share?.name ?? shareId;

  const [sort, setSort] = useState<{ key: SortKey; order: SortOrder }>({
    key: "name",
    order: "asc",
  });
  const onSort = useCallback((key: SortKey) => {
    setSort((current) =>
      current.key === key
        ? { key, order: current.order === "asc" ? "desc" : "asc" }
        : { key, order: "asc" },
    );
  }, []);

  const [searchText, setSearchText] = useState("");
  const trimmed = searchText.trim();
  const debounced = useDebouncedValue(trimmed, SEARCH_DELAY_MS);
  // Vaciar la caja cierra los resultados al momento, sin esperar al retardo.
  const activeQuery = trimmed ? debounced : "";

  const downloads = useDownloads(shareId);

  function openFolder(target: string) {
    setSearchText("");
    navigate(explorerHref(shareId, target));
  }

  /** Un archivo de la búsqueda se abre en el visor, dentro de su carpeta. */
  function openFile(filePath: string) {
    setSearchText("");
    navigate(viewerHref(shareId, filePath), { state: { viewer: true } });
  }

  const folderName = splitPath(path).at(-1) ?? shareName;
  useDocumentTitle(folderName);

  // Foco al llegar a una carpeta desde otra del mismo share (Intro, clic, Atrás,
  // migas): se calcula al cambiar la ruta, antes de montar el nuevo listado.
  const [arrival, setArrival] = useState<{ path: string; focus: Arrival }>({
    path,
    focus: null,
  });
  if (arrival.path !== path) setArrival({ path, focus: arrivalFocus(arrival.path, path) });

  // Recuento de la carpeta (lo da el listado; se conserva mientras se busca).
  const [count, setCount] = useState<{ path: string; total: number } | null>(null);
  const onTotal = useCallback((total: number) => setCount({ path, total }), [path]);

  const searchBox = (
    <SearchBox
      shareName={shareName}
      value={searchText}
      onChange={setSearchText}
      wide={!compact && headerSlot !== null}
    />
  );

  return (
    <div className="flex flex-1 flex-col gap-4 pb-20 sm:pb-0">
      {/* Escritorio: el buscador ocupa la barra superior (ADR 0027 §46). */}
      {!compact && headerSlot && createPortal(searchBox, headerSlot)}
      {/* Migas encima del título; el título, grande y con su insignia al lado (§45). */}
      <header className="flex flex-col gap-1">
        <Breadcrumbs shareId={shareId} shareName={shareName} path={path} compact={compact} />
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className="min-w-0 max-w-full truncate text-2xl font-semibold" title={folderName}>
            {folderName}
          </h1>
          {share && <PermissionBadge share={share} />}
          {count?.path === path && (
            <span className="text-sm text-muted">{countText(count.total)}</span>
          )}
        </div>
        {(compact || !headerSlot) && <div className="mt-2">{searchBox}</div>}
      </header>

      {share?.read_only && (
        <Alert tone="info">
          Esta carpeta compartida está montada en solo lectura: puedes ver y descargar, pero no
          modificar su contenido.
        </Alert>
      )}

      {downloads.archive.isError && (
        <Alert tone="error">{errorMessage(downloads.archive.error)}</Alert>
      )}

      {activeQuery ? (
        <SearchResults
          shareId={shareId}
          shareName={shareName}
          query={activeQuery}
          onOpenFolder={openFolder}
          onOpenFile={openFile}
        />
      ) : (
        <FolderView
          key={path}
          shareId={shareId}
          share={share}
          shareName={shareName}
          path={path}
          folderName={folderName}
          sort={sort.key}
          order={sort.order}
          onSort={onSort}
          compact={compact}
          downloads={downloads}
          onOpenFolder={openFolder}
          arrival={arrival.path === path ? arrival.focus : null}
          onTotal={onTotal}
        />
      )}
    </div>
  );
}

function SearchBox({
  shareName,
  value,
  onChange,
  wide,
}: {
  shareName: string;
  value: string;
  onChange: (value: string) => void;
  /** En la barra superior: ocupa el hueco disponible (hasta `max-w-3xl`). */
  wide: boolean;
}) {
  return (
    <div role="search" className={`relative w-full ${wide ? "max-w-3xl" : "sm:max-w-md"}`}>
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted"
      />
      <input
        type="search"
        aria-label={`Buscar en ${shareName}`}
        placeholder={`Buscar en ${shareName}…`}
        maxLength={255}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            onChange("");
          }
        }}
        className="min-h-11 w-full rounded-sm border border-control bg-surface pl-9 pr-11 text-base text-fg sm:min-h-10 sm:pr-9 sm:text-sm [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label="Borrar búsqueda"
          className="absolute right-0 top-1/2 inline-flex size-11 -translate-y-1/2 sm:right-1 sm:size-8 items-center justify-center rounded-sm text-muted hover:text-fg"
        >
          <X aria-hidden="true" className="size-4" />
        </button>
      )}
    </div>
  );
}

interface FolderViewProps {
  shareId: string;
  share: Share | undefined;
  shareName: string;
  path: string;
  folderName: string;
  sort: SortKey;
  order: SortOrder;
  onSort: (key: SortKey) => void;
  compact: boolean;
  downloads: ReturnType<typeof useDownloads>;
  onOpenFolder: (path: string) => void;
  /** A dónde va el foco al llegar desde otra carpeta (ver `arrivalFocus`). */
  arrival: Arrival;
  onTotal: (total: number) => void;
}

/** Tiempo que una fila queda resaltada tras crearla o renombrarla en móvil. */
const HIGHLIGHT_MS = 2000;

/** Listado de una carpeta; se monta de nuevo al cambiar de ruta (selección limpia). */
type DialogState =
  | { type: "new-folder" }
  | { type: "rename"; entry: Entry }
  | { type: "move"; entries: Entry[] }
  | { type: "delete"; entries: Entry[] };

function FolderView({
  shareId,
  share,
  shareName,
  path,
  folderName,
  sort,
  order,
  onSort,
  compact,
  downloads,
  onOpenFolder,
  arrival,
  onTotal,
}: FolderViewProps) {
  const listing = useInfiniteQuery({
    queryKey: ["entries", shareId, path, sort, order],
    queryFn: ({ pageParam, signal }) =>
      api.entries(shareId, { path, sort, order, cursor: pageParam }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    // Al reordenar se conserva el listado anterior hasta que llega el nuevo.
    placeholderData: keepPreviousData,
  });

  const entries = useMemo(
    () => listing.data?.pages.flatMap((page) => page.entries) ?? [],
    [listing.data],
  );
  const total = listing.data?.pages[0]?.total ?? entries.length;
  const loaded = listing.data !== undefined;

  useEffect(() => {
    if (loaded) onTotal(total);
  }, [loaded, total, onTotal]);

  const [selection, setSelection] = useState<Set<string>>(() => new Set());
  const selectedEntries = entries.filter((entry) => selection.has(entry.path) && !entry.disabled);
  const canEdit = share?.access === "edit" && !share.read_only;
  const isAdmin = useCurrentUser().role === "admin";
  const toast = useToast();
  const queryClient = useQueryClient();

  const uploadFlow = useUploadFlow({ shareId, shareName, folder: path });
  // En móvil, el panel de subidas ocupa la franja inferior: lo flotante se eleva.
  const panelShown = useUploads().state.items.length > 0;
  const panelSpace = useUploadPanelSpace();

  const { fetchNextPage } = listing;
  const loadMore = useCallback(() => void fetchNextPage(), [fetchNextPage]);

  /** Página siguiente para el visor: todas las entradas cargadas tras pedirla. */
  const loadMoreForViewer = useCallback(async (): Promise<MoreEntries | null> => {
    const result = await fetchNextPage();
    if (result.isFetchNextPageError || !result.data) return null;
    return {
      entries: result.data.pages.flatMap((item) => item.entries),
      hasNextPage: result.hasNextPage,
    };
  }, [fetchNextPage]);

  const viewer = useFolderViewer({
    entries,
    hasNextPage: listing.hasNextPage,
    isFetchingNextPage: listing.isFetchingNextPage,
    fetchNextPageFailed: listing.isFetchNextPageError,
    loadMore: loadMoreForViewer,
  });

  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [menu, setMenu] = useState<{ entry: Entry; anchor: HTMLElement } | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    targets: Entry[];
    offset: MenuPoint;
    row: HTMLElement;
  } | null>(null);
  const [focusPath, setFocusPath] = useState<string | null>(null);
  const clearFocusPath = useCallback(() => setFocusPath(null), []);
  const [highlightPath, setHighlightPath] = useState<string | null>(null);
  const emptyHeadingRef = useRef<HTMLHeadingElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!highlightPath) return;
    const timer = window.setTimeout(() => setHighlightPath(null), HIGHLIGHT_MS);
    return () => window.clearTimeout(timer);
  }, [highlightPath]);

  // Al llegar desde otra carpeta: al entrar, el foco va a la primera fila (o al
  // aviso de carpeta vacía); al volver, a la fila de la carpeta de la que se
  // viene (si no está en lo cargado, a la primera). Así no se queda en <body>.
  const arrivalDone = useRef(false);
  useEffect(() => {
    if (!arrival || arrivalDone.current || !loaded) return;
    arrivalDone.current = true;
    const first = entries[0];
    if (!first) {
      emptyHeadingRef.current?.focus();
      return;
    }
    const back =
      arrival.kind === "entry" ? entries.find((entry) => entry.path === arrival.path) : undefined;
    setFocusPath((back ?? first).path);
  }, [arrival, loaded, entries]);

  // Al cerrar el visor, el foco vuelve a la fila del último archivo mostrado.
  const lastViewed = useRef<string | null>(null);
  useEffect(() => {
    if (viewer.name !== null) {
      lastViewed.current = viewer.name;
      return;
    }
    const last = lastViewed.current;
    lastViewed.current = null;
    const target = last === null ? undefined : entries.find((entry) => entry.name === last);
    if (target) setFocusPath(target.path);
  }, [viewer.name, entries]);

  /** Máximo de rutas por petición: se bloquea la acción con un aviso claro. */
  function withinLimit(count: number): boolean {
    if (count <= MAX_BATCH_PATHS) return true;
    toast.error(BATCH_LIMIT_MESSAGE);
    return false;
  }

  function refreshListings() {
    void queryClient.invalidateQueries({ queryKey: ["entries", shareId] });
    void queryClient.invalidateQueries({ queryKey: ["folder-picker", shareId] });
  }

  /** Quita de la selección lo que ya no está en esta carpeta y recarga. */
  function afterBatch(removed: string[]) {
    if (removed.length > 0) {
      setSelection((current) => {
        const next = new Set(current);
        for (const item of removed) next.delete(item);
        return next;
      });
    }
    refreshListings();
  }

  /**
   * Enfoca un elemento creado o renombrado cuando llegue el listado. En
   * escritorio queda además seleccionado (como al moverse con las flechas); en
   * móvil solo se resalta un momento, para no entrar en modo selección sin querer.
   */
  function selectAndFocus(entry: Entry) {
    if (compact) {
      setHighlightPath(entry.path);
    } else {
      setSelection(new Set([entry.path]));
    }
    setFocusPath(entry.path);
    refreshListings();
  }

  /** Limpia la selección y devuelve el foco a la fila activa (el botón desaparece). */
  function clearSelection() {
    setSelection(new Set());
    listRef.current?.querySelector<HTMLElement>('[role="row"][tabindex="0"]')?.focus();
  }

  function startMove(targets: Entry[]) {
    if (targets.length === 0 || !withinLimit(targets.length)) return;
    setDialog({ type: "move", entries: targets });
  }

  function startDelete(targets: Entry[]) {
    if (targets.length === 0 || !withinLimit(targets.length)) return;
    setDialog({ type: "delete", entries: targets });
  }

  function startRename(target: Entry | undefined) {
    if (target && !target.disabled) setDialog({ type: "rename", entry: target });
  }

  function download(targets: Entry[]) {
    if (withinLimit(targets.length)) downloads.downloadEntries(targets);
  }

  const edit: EditHandlers = {
    onNewFolder: () => setDialog({ type: "new-folder" }),
    onRename: () => {
      if (selectedEntries.length === 1) startRename(selectedEntries[0]);
    },
    onMove: () => startMove(selectedEntries),
    onDelete: () => startDelete(selectedEntries),
  };

  /** F2 y Supr: actúan sobre la selección o, si no hay, sobre la fila con el foco. */
  function onKeyCommand(command: "rename" | "delete", focused: Entry) {
    const targets =
      selectedEntries.length > 0 ? selectedEntries : focused.disabled ? [] : [focused];
    if (command === "delete") startDelete(targets);
    else if (targets.length === 1) startRename(targets[0]);
  }

  function onMenuAction(action: EntryAction) {
    if (!menu) return;
    const { entry, anchor } = menu;
    setMenu(null);
    // El diálogo que se abre a continuación devolverá el foco al botón «⋯».
    anchor.focus();
    if (action === "open") open(entry);
    else if (action === "download") downloads.downloadFile(entry.path);
    else if (action === "rename") startRename(entry);
    else if (action === "move") startMove([entry]);
    else startDelete([entry]);
  }

  function closeMenu() {
    menu?.anchor.focus();
    setMenu(null);
  }

  /**
   * Clic derecho sobre una fila de la selección: el menú actúa sobre toda ella
   * (como en un explorador de escritorio). Sobre otra fila, solo sobre esa, que
   * EntryGrid deja como única seleccionada.
   */
  function openContextMenu(entry: Entry, offset: MenuPoint, row: HTMLElement) {
    const targets = selection.has(entry.path) ? selectedEntries : [entry];
    setContextMenu({ targets, offset, row });
  }

  function onContextAction(action: EntryAction) {
    if (!contextMenu) return;
    const { targets, row } = contextMenu;
    const [first] = targets;
    setContextMenu(null);
    // El diálogo que se abre a continuación devolverá el foco a la fila.
    if (row.isConnected) row.focus();
    if (action === "open") {
      if (first) open(first);
    } else if (action === "download") download(targets);
    else if (action === "rename") startRename(first);
    else if (action === "move") startMove(targets);
    else startDelete(targets);
  }

  const closeContextMenu = useCallback(
    (restoreFocus: boolean) => {
      if (restoreFocus && contextMenu?.row.isConnected) contextMenu.row.focus();
      setContextMenu(null);
    },
    [contextMenu],
  );

  function open(entry: Entry) {
    if (entry.disabled) return;
    if (entry.kind === "dir") onOpenFolder(entry.path);
    else if (entry.kind === "file") viewer.open(entry.name);
  }

  if (listing.isPending) return <ListingSkeleton />;
  if (listing.isError && !listing.data) {
    return <ExplorerError
        error={listing.error}
        onRetry={() => void listing.refetch()}
        shareId={shareId}
        shareName={shareName}
        path={path}
      />;
  }

  return (
    <div ref={listRef} className="flex flex-1 flex-col gap-3">
      <Toolbar
        selected={selectedEntries.length}
        canEdit={canEdit}
        compact={compact}
        folderEmpty={total === 0}
        archivePending={downloads.archive.isPending}
        onDownload={() => download(selectedEntries)}
        onDownloadFolder={() => downloads.downloadFolder(path)}
        onClear={clearSelection}
        edit={edit}
        // En escritorio «Nueva carpeta» es un botón de la barra (§62): el menú
        // queda con Archivos y Carpeta.
        upload={
          <UploadMenu
            onPicked={(picked) => void uploadFlow.start(picked)}
            pending={uploadFlow.pending}
          />
        }
      />
      {compact && entries.length > 0 && (
        <CompactSort sort={sort} order={order} onSort={onSort} />
      )}
      {listing.isFetchNextPageError && (
        <Alert tone="error">
          No se pudieron cargar más elementos: {errorMessage(listing.error)}{" "}
          <button type="button" className="underline" onClick={loadMore}>
            Reintentar
          </button>
        </Alert>
      )}
      {entries.length === 0 ? (
        <EmptyFolder
          headingRef={emptyHeadingRef}
          canEdit={canEdit}
          compact={compact}
          onNewFolder={edit.onNewFolder}
          upload={
            // El mismo menú «Subir» de la barra, abierto desde el texto (§44).
            <UploadMenu
              variant="link"
              onPicked={(picked) => void uploadFlow.start(picked)}
              pending={uploadFlow.pending}
            />
          }
        />
      ) : (
        <EntryGrid
          label={`Contenido de ${folderName}`}
          entries={entries}
          total={total}
          selection={selection}
          onSelectionChange={setSelection}
          sort={sort}
          order={order}
          onSort={onSort}
          onOpen={open}
          compact={compact}
          hasNextPage={listing.hasNextPage && !listing.isFetchNextPageError}
          isFetchingNextPage={listing.isFetchingNextPage}
          fetchNextPage={loadMore}
          onKeyCommand={canEdit ? onKeyCommand : undefined}
          onRowMenu={compact ? (entry, anchor) => setMenu({ entry, anchor }) : undefined}
          onRowContextMenu={compact ? undefined : openContextMenu}
          focusPath={focusPath}
          onFocusHandled={clearFocusPath}
          highlightPath={highlightPath}
        />
      )}
      {compact && selectedEntries.length > 0 && (
        <SelectionBar
          selected={selectedEntries.length}
          canEdit={canEdit}
          archivePending={downloads.archive.isPending}
          onDownload={() => download(selectedEntries)}
          onClear={clearSelection}
          edit={edit}
          raised={panelShown}
        />
      )}
      {compact && canEdit && selectedEntries.length === 0 && (
        <UploadMenu
          variant="fab"
          raised={panelShown}
          onPicked={(picked) => void uploadFlow.start(picked)}
          pending={uploadFlow.pending}
          onNewFolder={edit.onNewFolder}
        />
      )}
      {/* Móvil: la lista se desplaza con la página; el panel de subidas y la
          barra o el botón flotante no deben tapar la última fila. */}
      {compact && panelShown && (
        // Lo que mide el panel (minimizado o desplegado, §58), al menos la franja
        // del panel minimizado.
        <div aria-hidden="true" className="min-h-14" style={{ height: panelSpace }} />
      )}
      {canEdit && (
        <DropOverlay
          destination={[shareName, ...splitPath(path)].join(" › ")}
          onDrop={(picked) => void uploadFlow.start(picked)}
        />
      )}
      {uploadFlow.dialogs}
      {viewer.name !== null && (
        <Viewer
          shareId={shareId}
          name={viewer.name}
          entry={viewer.entry}
          status={viewer.status}
          position={viewer.position}
          onPrevious={viewer.onPrevious}
          onNext={viewer.onNext}
          navigating={viewer.navigating}
          onClose={viewer.close}
          onDownload={(entry) => downloads.downloadFile(entry.path)}
        />
      )}
      {contextMenu && !compact && (
        <ContextMenu
          targets={contextMenu.targets}
          anchor={contextMenu.row}
          offset={contextMenu.offset}
          canEdit={canEdit}
          onAction={onContextAction}
          onClose={closeContextMenu}
        />
      )}
      {menu && (
        <EntryMenu
          entry={menu.entry}
          canEdit={canEdit}
          onAction={onMenuAction}
          onClose={closeMenu}
        />
      )}
      {dialog?.type === "new-folder" && (
        <NameDialog
          mode="create"
          shareId={shareId}
          parent={path}
          onClose={() => setDialog(null)}
          onDone={(created) => {
            setDialog(null);
            toast.success(`Carpeta «${created.name}» creada.`);
            selectAndFocus(created);
          }}
        />
      )}
      {dialog?.type === "rename" && (
        <NameDialog
          mode="rename"
          shareId={shareId}
          entry={dialog.entry}
          onClose={() => setDialog(null)}
          onDone={(renamed) => {
            setDialog(null);
            toast.success(`«${dialog.entry.name}» se renombró como «${renamed.name}».`);
            selectAndFocus(renamed);
          }}
        />
      )}
      {dialog?.type === "move" && (
        <MoveDialog
          shareId={shareId}
          shareName={shareName}
          currentPath={path}
          entries={dialog.entries}
          onClose={() => setDialog(null)}
          onDone={afterBatch}
        />
      )}
      {dialog?.type === "delete" && (
        <DeleteDialog
          shareId={shareId}
          entries={dialog.entries}
          isAdmin={isAdmin}
          onClose={() => setDialog(null)}
          onDone={(removed) => {
            afterBatch(removed);
            void queryClient.invalidateQueries({ queryKey: ["trash", shareId] });
          }}
        />
      )}
    </div>
  );
}

/** Ordenación en móvil, donde no hay cabeceras de columna. */
function CompactSort({
  sort,
  order,
  onSort,
}: {
  sort: SortKey;
  order: SortOrder;
  onSort: (key: SortKey) => void;
}) {
  return (
    <div className="flex items-center gap-2 text-sm">
      <label htmlFor="orden-movil" className="text-muted">
        Ordenar por
      </label>
      <select
        id="orden-movil"
        value={sort}
        onChange={(event) => onSort(event.target.value as SortKey)}
        className="min-h-11 rounded-sm border border-control bg-surface px-2 text-fg"
      >
        {(Object.keys(SORT_LABELS) as SortKey[]).map((key) => (
          <option key={key} value={key}>
            {SORT_LABELS[key]}
          </option>
        ))}
      </select>
      <button
        type="button"
        onClick={() => onSort(sort)}
        className="min-h-11 rounded-sm border border-line bg-surface px-3 text-fg"
      >
        {order === "asc" ? "Ascendente" : "Descendente"}
      </button>
    </div>
  );
}
