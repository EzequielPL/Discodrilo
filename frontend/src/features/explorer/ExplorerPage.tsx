import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { CopyCheck, FolderDown, FolderPlus } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { Alert } from "@/components/ui/Alert";
import { errorMessage } from "@/components/ui/QueryState";
import { useToast } from "@/components/ui/Toast";
import { SearchButton } from "@/features/search/SearchButton";
import { canEditShare } from "@/features/shares/access";
import { PermissionBadge } from "@/features/shares/PermissionBadge";
import { DropOverlay } from "@/features/transfers/DropOverlay";
import { UploadMenu } from "@/features/transfers/UploadMenu";
import { useUploadFlow } from "@/features/transfers/useUploadFlow";
import { useFolderViewer, type MoreEntries } from "@/features/viewer/useFolderViewer";
import { VIEW_PARAM } from "@/features/viewer/useViewerUrl";
import { Viewer } from "@/features/viewer/Viewer";
import { api, ApiError } from "@/lib/api";
import { useDocumentTitle } from "@/lib/useDocumentTitle";
import { BATCH_LIMIT_MESSAGE, MAX_BATCH_PATHS } from "@/lib/validation";
import type { Entry, Share, SortKey } from "@/types/api";
import { countText } from "./BatchSummary";
import { Breadcrumbs } from "./Breadcrumbs";
import { ContextMenu, EntryContextMenu, menuOffset, type MenuItem, type MenuPoint } from "./ContextMenu";
import { EntryListing } from "./EntryListing";
import { EntryMenu, type EntryAction } from "./EntryMenu";
import { useFolderView, type FolderViewMode } from "./folderView";
import { MoveDialog } from "./MoveDialog";
import { NameDialog } from "./NameDialog";
import { EmptyFolder, ExplorerError, ListingSkeleton } from "./ExplorerStates";
import { useCompactLayout } from "./hooks";
import { arrivalFocus, explorerHref, pathFromPathname, splitPath, type Arrival } from "./paths";
import { SortMenu, type Sort } from "./SortMenu";
import { SelectionBar, Toolbar, type EditHandlers } from "./Toolbar";
import { useDownloads } from "./useDownloads";
import { useTrashEntries } from "./useTrashEntries";
import { ViewSwitch } from "./ViewSwitch";

/** `/s/:shareId/*`: la ruta dentro del share sale del pathname, segmento a segmento. */
export function ExplorerRoute() {
  const { shareId = "" } = useParams();
  const location = useLocation();
  const path = pathFromPathname(location.pathname);
  // Cambiar de share reinicia el orden.
  return <ExplorerPage key={shareId} shareId={shareId} path={path} />;
}

function ExplorerPage({ shareId, path }: { shareId: string; path: string }) {
  const navigate = useNavigate();
  const compact = useCompactLayout();
  const shares = useQuery({ queryKey: ["shares"], queryFn: api.shares });
  const share = shares.data?.shares.find((item) => item.id === shareId);
  // Quitada por un administrador, sin permiso o con un enlace que no vale.
  const shareGone = shares.isSuccess && !share;
  const shareName = share?.name ?? (shareGone ? "Carpeta no disponible" : shareId);

  const [sort, setSort] = useState<Sort>({
    key: "name",
    order: "asc",
  });
  /** Desde una cabecera de columna: repetir invierte el sentido. */
  const onSort = useCallback((key: SortKey) => {
    setSort((current) =>
      current.key === key
        ? { key, order: current.order === "asc" ? "desc" : "asc" }
        : { key, order: "asc" },
    );
  }, []);

  const [view, setView] = useFolderView();
  const toast = useToast();
  // Con el visor abierto un aviso emergente queda detrás: lo dice el propio visor (§158).
  const [params] = useSearchParams();
  const viewing = params.get(VIEW_PARAM);
  const downloads = useDownloads(shareId, (error) => {
    if (viewing === null) toast.error(errorMessage(error));
  });
  const { reset: forgetDownload } = downloads.file;
  // Al cambiar de archivo o cerrar, el motivo ya no va con lo que se ve.
  useEffect(() => forgetDownload(), [viewing, forgetDownload]);

  function openFolder(target: string) {
    navigate(explorerHref(shareId, target));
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

  // Recuento de la carpeta (lo da el listado); null si no existe.
  const [count, setCount] = useState<{ path: string; total: number | null } | null>(null);
  const onTotal = useCallback((total: number | null) => setCount({ path, total }), [path]);
  const total = count?.path === path ? count.total : undefined;

  return (
    <div className="flex flex-1 flex-col gap-4 pb-20 sm:pb-0">
      {/* Migas encima del título; el título, grande y con su insignia al lado (ADR 0027
          §45). A la derecha, la lupa (en móvil, en la barra superior, §93). */}
      <header className="flex items-end gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <Breadcrumbs
            shareId={shareId}
            shareName={shareName}
            path={path}
            kind={share?.kind}
            canEdit={share !== undefined && canEditShare(share)}
            compact={compact}
          />
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="min-w-0 max-w-full truncate text-2xl font-semibold" title={folderName}>
              {folderName}
            </h1>
            {/* De una carpeta que no existe no hay permiso que decir. */}
            {share && total !== null && <PermissionBadge share={share} />}
            {typeof total === "number" && (
              <span className="text-sm text-muted">{countText(total)}</span>
            )}
          </div>
        </div>
        <SearchButton className="max-md:hidden" />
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

      <FolderView
        key={path}
        shareId={shareId}
        share={share}
        shareName={shareName}
        shareGone={shareGone}
        path={path}
        folderName={folderName}
        sort={sort}
        onSort={onSort}
        onSortChange={setSort}
        view={view}
        onViewChange={setView}
        compact={compact}
        downloads={downloads}
        downloadError={downloads.file.error && errorMessage(downloads.file.error)}
        onOpenFolder={openFolder}
        arrival={arrival.path === path ? arrival.focus : null}
        onTotal={onTotal}
      />
    </div>
  );
}

interface FolderViewProps {
  shareId: string;
  share: Share | undefined;
  shareName: string;
  /** El share ya no está entre los del usuario. */
  shareGone: boolean;
  path: string;
  folderName: string;
  sort: Sort;
  onSort: (key: SortKey) => void;
  onSortChange: (sort: Sort) => void;
  view: FolderViewMode;
  onViewChange: (view: FolderViewMode) => void;
  compact: boolean;
  downloads: ReturnType<typeof useDownloads>;
  /** Por qué no se pudo descargar el archivo abierto en el visor. */
  downloadError: string | null;
  onOpenFolder: (path: string) => void;
  /** A dónde va el foco al llegar desde otra carpeta (ver `arrivalFocus`). */
  arrival: Arrival;
  /** Elementos de la carpeta, o null si no existe. */
  onTotal: (total: number | null) => void;
}

/** Tiempo que una fila queda resaltada tras crearla o renombrarla en móvil. */
const HIGHLIGHT_MS = 2000;

/** Listado de una carpeta; se monta de nuevo al cambiar de ruta (selección limpia). */
type DialogState =
  | { type: "new-folder" }
  | { type: "rename"; entry: Entry }
  | { type: "move"; entries: Entry[] };

function FolderView({
  shareId,
  share,
  shareName,
  shareGone,
  path,
  folderName,
  sort: { key: sort, order },
  onSort,
  onSortChange,
  view,
  onViewChange,
  compact,
  downloads,
  downloadError,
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
  const folders = listing.data?.pages[0]?.folders ?? 0;
  const loaded = listing.data !== undefined;

  const [selection, setSelection] = useState<Set<string>>(() => new Set());
  const selectable = entries.filter((entry) => !entry.disabled);
  const selectedEntries = selectable.filter((entry) => selection.has(entry.path));
  // Con parte de la carpeta sin cargar, «500 seleccionados» parecía toda la carpeta (§157).
  const selectedOf = listing.hasNextPage && selectedEntries.length > 1 ? total : null;
  const canEdit = share !== undefined && canEditShare(share);
  const toast = useToast();
  const queryClient = useQueryClient();

  // Si la carpeta ya no está, puede ser porque se ha quitado el share: se actualiza
  // la lista, que es lo que distingue los dos casos (y lo que muestra el menú).
  const missing = listing.error instanceof ApiError && listing.error.status === 404;
  useEffect(() => {
    if (missing) void queryClient.invalidateQueries({ queryKey: ["shares"] });
  }, [missing, queryClient]);
  useEffect(() => {
    if (missing) onTotal(null);
    else if (loaded) onTotal(total);
  }, [missing, loaded, total, onTotal]);

  const uploadFlow = useUploadFlow({ shareId, shareName, folder: path });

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
    /** Elementos sobre los que actúa; vacío, la carpeta abierta (§94). */
    targets: Entry[];
    offset: MenuPoint;
    anchor: HTMLElement;
    /** Quien recupera el foco: la fila o, desde la cabecera, su botón o la fila activa. */
    returnFocus: HTMLElement | null;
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

  function deselect(paths: string[]) {
    if (paths.length === 0) return;
    setSelection((current) => {
      const next = new Set(current);
      for (const item of paths) next.delete(item);
      return next;
    });
  }

  /** Quita de la selección lo que ya no está en esta carpeta y recarga. */
  function afterBatch(removed: string[]) {
    deselect(removed);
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

  /** Lo que ha vuelto con «Deshacer», igual: seleccionado o, en móvil, resaltado. */
  function showRestored([first, ...rest]: string[]) {
    if (first === undefined) return;
    if (compact) setHighlightPath(first);
    else setSelection(new Set([first, ...rest]));
    setFocusPath(first);
  }

  const { trash, dialog: trashResult } = useTrashEntries({
    shareId,
    entries,
    onRemoved: deselect,
    onRestored: showRestored,
    onFocusPath: setFocusPath,
    emptyHeadingRef,
  });

  function activeRow() {
    return listRef.current?.querySelector<HTMLElement>('[role="row"][data-active]') ?? null;
  }

  /** Desde el menú «⋯» (móvil): lo mismo que la pulsación larga. */
  function toggleSelected({ path: target }: Entry) {
    const next = new Set(selection);
    if (!next.delete(target)) next.add(target);
    setSelection(next);
  }

  /** Limpia la selección y devuelve el foco a la fila activa (el botón desaparece). */
  function clearSelection() {
    setSelection(new Set());
    activeRow()?.focus();
  }

  function startMove(targets: Entry[]) {
    if (targets.length === 0 || !withinLimit(targets.length)) return;
    setDialog({ type: "move", entries: targets });
  }

  function startDelete(targets: Entry[]) {
    if (targets.length === 0 || !withinLimit(targets.length)) return;
    void trash(targets);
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
    else if (action === "select") toggleSelected(entry);
    else if (action === "download") download([entry]);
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
   * useEntryList deja como única seleccionada.
   */
  function openContextMenu(entry: Entry, offset: MenuPoint, row: HTMLElement) {
    const targets = selection.has(entry.path) ? selectedEntries : [entry];
    setContextMenu({ targets, offset, anchor: row, returnFocus: row });
  }

  /**
   * Clic derecho sobre la cabecera de columnas, un hueco o la carpeta vacía (§94): con algo
   * seleccionado, el menú de la selección; si no, el de la carpeta abierta.
   */
  function openFolderMenu(event: MouseEvent<HTMLElement>) {
    event.preventDefault();
    const control =
      event.target instanceof Element ? event.target.closest<HTMLElement>("button, input") : null;
    setContextMenu({
      targets: selectedEntries,
      offset: menuOffset(event),
      anchor: event.currentTarget,
      returnFocus: control ?? activeRow() ?? emptyHeadingRef.current,
    });
  }

  function selectAll() {
    closeContextMenu(false);
    setSelection(new Set(selectable.map((entry) => entry.path)));
    // En las filas, para seguir con Supr, Escape o las flechas.
    activeRow()?.focus();
  }

  function onContextAction(action: EntryAction) {
    if (!contextMenu) return;
    const { targets } = contextMenu;
    const [first] = targets;
    // El diálogo que se abre a continuación devolverá el foco a la fila.
    closeContextMenu(true);
    if (action === "open") {
      if (first) open(first);
    } else if (action === "download") download(targets);
    else if (action === "rename") startRename(first);
    else if (action === "move") startMove(targets);
    else if (action === "delete") startDelete(targets);
  }

  const closeContextMenu = useCallback(
    (restoreFocus: boolean) => {
      const target = contextMenu?.returnFocus;
      if (restoreFocus && target?.isConnected) target.focus();
      setContextMenu(null);
    },
    [contextMenu],
  );

  /** Opciones de la carpeta abierta: las de la barra y «Seleccionar todo» (§94). */
  function folderGroups(): MenuItem[][] {
    const select: MenuItem = {
      label: listing.hasNextPage ? "Seleccionar todo lo cargado" : "Seleccionar todo",
      icon: CopyCheck,
      shortcut: { label: "Ctrl+A", aria: "Control+A" },
      onSelect: selectAll,
    };
    const create: MenuItem = {
      label: "Nueva carpeta",
      icon: FolderPlus,
      onSelect: () => {
        closeContextMenu(true);
        edit.onNewFolder();
      },
    };
    const download: MenuItem = {
      label: "Descargar carpeta",
      icon: FolderDown,
      onSelect: () => {
        closeContextMenu(true);
        downloads.downloadFolder(path);
      },
    };
    return [
      selectable.length > 0 ? [select] : [],
      // Vacía no hay nada que descargar (el botón de la barra se deshabilita).
      [...(canEdit ? [create] : []), ...(total > 0 ? [download] : [])],
    ];
  }

  function open(entry: Entry) {
    if (entry.disabled) return;
    if (entry.kind === "dir") onOpenFolder(entry.path);
    else if (entry.kind === "file") viewer.open(entry.name);
  }

  if (listing.isPending) return <ListingSkeleton />;
  // Con un 404 no se deja a la vista el listado anterior.
  if (listing.isError && (missing || !listing.data)) {
    return <ExplorerError
        error={listing.error}
        onRetry={() => void listing.refetch()}
        shareId={shareId}
        shareName={shareName}
        shareGone={shareGone}
        path={path}
      />;
  }

  return (
    <div ref={listRef} className="flex flex-1 flex-col gap-3">
      <Toolbar
        selected={selectedEntries.length}
        selectedOf={selectedOf}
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
        listOptions={
          total > 0 && (
            <>
              <SortMenu
                sort={{ key: sort, order }}
                hasFiles={total > folders}
                onChange={onSortChange}
              />
              {/* Solo cambia las carpetas: sin ninguna, no haría nada (ADR 0027 §131). */}
              {folders > 0 && <ViewSwitch view={view} onChange={onViewChange} />}
            </>
          )
        }
      />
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
          onContextMenu={compact ? undefined : openFolderMenu}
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
        <EntryListing
          folderName={folderName}
          view={view}
          entries={entries}
          total={total}
          folders={folders}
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
          onFolderContextMenu={openFolderMenu}
          focusPath={focusPath}
          onFocusHandled={clearFocusPath}
          highlightPath={highlightPath}
        />
      )}
      {compact && selectedEntries.length > 0 && (
        <SelectionBar
          selected={selectedEntries.length}
          selectedOf={selectedOf}
          canEdit={canEdit}
          archivePending={downloads.archive.isPending}
          onDownload={() => download(selectedEntries)}
          onClear={clearSelection}
          edit={edit}
        />
      )}
      {compact && canEdit && selectedEntries.length === 0 && (
        <UploadMenu
          variant="fab"
          onPicked={(picked) => void uploadFlow.start(picked)}
          pending={uploadFlow.pending}
          onNewFolder={edit.onNewFolder}
        />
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
          downloadError={downloadError}
        />
      )}
      {contextMenu && !compact && contextMenu.targets.length > 0 && (
        <EntryContextMenu
          targets={contextMenu.targets}
          anchor={contextMenu.anchor}
          offset={contextMenu.offset}
          canEdit={canEdit}
          onAction={onContextAction}
          onClose={closeContextMenu}
        />
      )}
      {contextMenu && !compact && contextMenu.targets.length === 0 && (
        <ContextMenu
          label={`Acciones de la carpeta ${folderName}`}
          heading={folderName}
          anchor={contextMenu.anchor}
          offset={contextMenu.offset}
          onClose={closeContextMenu}
          groups={folderGroups()}
        />
      )}
      {menu && (
        <EntryMenu
          entry={menu.entry}
          selected={selection.has(menu.entry.path)}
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
          shareKind={share?.kind}
          currentPath={path}
          entries={dialog.entries}
          onClose={() => setDialog(null)}
          onDone={afterBatch}
          onRestored={showRestored}
        />
      )}
      {trashResult}
    </div>
  );
}
