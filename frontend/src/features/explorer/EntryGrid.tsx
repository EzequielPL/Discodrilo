import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  useReactTable,
} from "@tanstack/react-table";
import {
  defaultRangeExtractor,
  useVirtualizer,
  useWindowVirtualizer,
  type Range,
} from "@tanstack/react-virtual";
import { ArrowDown, ArrowUp, ArrowUpDown, Ellipsis } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type SyntheticEvent,
} from "react";
import { useUploadPanelSpace } from "@/features/transfers/panelSpace";
import { useRemPx } from "@/lib/rootScale";
import type { Entry, SortKey, SortOrder } from "@/types/api";
import { dateText, kindLabel, sizeText } from "./describe";
import type { MenuPoint } from "./ContextMenu";
import { EntryIcon } from "./EntryIcon";

/**
 * Medidas en rem (como el CSS): alto de fila del sistema visual (`h-row`, 3rem
 * = 48 px a escala 1), fila de móvil, margen bajo la caja (el `p-6` de main) y
 * alto mínimo de la caja. Se pasan a px con el tamaño real de 1rem, que crece en
 * escritorio (ADR 0027 §50): así la fila virtual mide lo mismo que la cabecera.
 */
const ROW_REM = 3;
const COMPACT_ROW_REM = 3.75;
const BOTTOM_GAP_REM = 1.5;
const MIN_BOX_HEIGHT_REM = 18;
/** Separación entre la última fila y el panel de subidas. */
const PANEL_GAP_REM = 0.5;
const LONG_PRESS_MS = 500;
const LONG_PRESS_TOLERANCE = 10;
/** Filas que faltan por ver cuando se pide la página siguiente. */
const PREFETCH_ROWS = 20;

const COLUMNS_CLASS =
  "grid grid-cols-[3rem_minmax(12rem,1fr)_10rem_6rem_10rem] items-center min-w-[41rem]";

const column = createColumnHelper<Entry>();

const columns = [
  column.accessor("name", {
    id: "name",
    header: "Nombre",
    cell: (info) => (
      <span className="flex min-w-0 items-center gap-3">
        <EntryIcon entry={info.row.original} />
        <span className="truncate">{info.getValue()}</span>
      </span>
    ),
  }),
  column.accessor((entry) => kindLabel(entry), {
    id: "kind",
    header: "Tipo",
    cell: (info) => <span className="truncate text-muted">{info.getValue()}</span>,
  }),
  column.accessor("size", {
    id: "size",
    header: "Tamaño",
    cell: (info) => <span className="text-muted tabular-nums">{sizeText(info.row.original)}</span>,
  }),
  column.accessor("modified", {
    id: "modified",
    header: "Modificado",
    cell: (info) => <span className="text-muted">{dateText(info.row.original)}</span>,
  }),
];

interface EntryGridProps {
  label: string;
  entries: Entry[];
  total: number;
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
  /** F2 y Supr sobre una fila (solo con permiso de edición). */
  onKeyCommand?: (command: "rename" | "delete", focused: Entry) => void;
  /** Botón «⋯» de cada fila en móvil (menú por elemento). */
  onRowMenu?: (entry: Entry, button: HTMLElement) => void;
  /**
   * Menú contextual de escritorio (ADR 0027 §80): clic derecho, tecla Menú o
   * Mayús+F10 sobre una fila. La fila queda enfocada y, si no estaba en la
   * selección, pasa a ser la única seleccionada.
   */
  onRowContextMenu?: (entry: Entry, offset: MenuPoint, row: HTMLElement) => void;
  /** Ruta que debe recibir el foco cuando aparezca en el listado (p. ej. una carpeta nueva). */
  focusPath?: string | null;
  onFocusHandled?: () => void;
  /** Fila resaltada un momento sin seleccionarla (móvil, tras crear o renombrar). */
  highlightPath?: string | null;
}

type MoveMode = "select" | "extend" | "focus";

/** Flechas, Inicio/Fin y Re Pág/Av Pág: Mayús extiende; Ctrl/Cmd solo mueve el foco. */
function moveMode(event: KeyboardEvent): MoveMode {
  if (event.shiftKey) return "extend";
  if (event.ctrlKey || event.metaKey) return "focus";
  return "select";
}

/** La celda de la casilla no abre ni selecciona la fila: solo marca la casilla. */
function stop(event: SyntheticEvent) {
  event.stopPropagation();
}

/**
 * Listado virtualizado de una carpeta con semántica de rejilla (role="grid") y
 * el teclado de un explorador de archivos: las flechas (y Inicio/Fin, Re Pág/
 * Av Pág) mueven el foco y dejan seleccionada solo esa fila; con Mayús extienden
 * la selección desde el ancla; con Ctrl/Cmd mueven solo el foco. Espacio alterna
 * la fila enfocada, Intro abre, Ctrl+A selecciona todo y Escape limpia. Así
 * Supr, F2 y la barra actúan sobre lo que se ve seleccionado.
 * Ratón y tacto: casilla (toda su celda), clic, Mayús+clic (rango),
 * Ctrl/Cmd+clic y, en móvil, pulsación larga; la casilla es la alternativa
 * accesible a esta última.
 *
 * Desplazamiento: en escritorio, una caja que se ajusta al contenido y, si no
 * cabe, ocupa el alto que queda en la ventana con su propio scroll (cabecera de
 * columnas fija, sin scroll de página); en móvil la lista se desplaza con la
 * página (un solo scroll).
 */
export function EntryGrid({
  label,
  entries,
  total,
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
  focusPath = null,
  onFocusHandled,
  highlightPath = null,
}: EntryGridProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const rem = useRemPx();
  const headerHeight = Math.round(ROW_REM * rem);
  const rowHeight = compact ? Math.round(COMPACT_ROW_REM * rem) : headerHeight;
  const disabledHintId = useId();

  const [focusIndex, setFocusIndex] = useState(0);
  const activeIndex = Math.min(focusIndex, Math.max(entries.length - 1, 0));
  const anchorRef = useRef<number | null>(null);
  // Fila que debe recibir el foco cuando sea la activa (tras el render que la activa).
  const focusPending = useRef<number | null>(null);

  // La fila con el foco se renderiza siempre, aunque quede fuera de la vista,
  // para que el tabulador pueda volver a la rejilla.
  const rangeExtractor = useCallback(
    (range: Range) => {
      const indexes = defaultRangeExtractor(range);
      if (activeIndex < range.count && !indexes.includes(activeIndex)) {
        indexes.push(activeIndex);
        indexes.sort((a, b) => a - b);
      }
      return indexes;
    },
    [activeIndex],
  );

  // Móvil: distancia del cuerpo de la lista al principio del documento (para el
  // virtualizador de ventana). Escritorio: alto máximo de la caja.
  const [listOffset, setListOffset] = useState(0);
  const [maxHeight, setMaxHeight] = useState<number | undefined>(undefined);
  const [boxTop, setBoxTop] = useState(0);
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
    if (compact) {
      const body = bodyRef.current;
      if (body) setListOffset(Math.round(body.getBoundingClientRect().top + window.scrollY));
      return;
    }
    const box = scrollRef.current;
    if (!box) return;
    const top = box.getBoundingClientRect().top + window.scrollY;
    setBoxTop(Math.round(top));
    setMaxHeight(
      Math.max(
        Math.round(MIN_BOX_HEIGHT_REM * rem),
        Math.floor(viewportHeight - top - BOTTOM_GAP_REM * rem),
      ),
    );
  });

  // Escritorio: el panel de subidas flota abajo a la derecha (ADR 0027 §58). Si
  // las filas llegarían bajo él, se reserva al final de la lista lo que tapa,
  // para que la última fila se pueda ver y pulsar; si caben por encima, nada.
  const panelSpace = useUploadPanelSpace();
  const panelGap = PANEL_GAP_REM * rem;
  const reachesPanel =
    boxTop + headerHeight + entries.length * rowHeight > viewportHeight - panelSpace - panelGap;
  const panelReserve =
    !compact && panelSpace > 0 && reachesPanel
      ? Math.max(0, Math.ceil(panelSpace + panelGap - BOTTOM_GAP_REM * rem))
      : 0;

  const boxVirtualizer = useVirtualizer({
    enabled: !compact,
    count: entries.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 8,
    // La cabecera de columnas fija ocupa la primera fila de la caja.
    scrollMargin: headerHeight,
    paddingEnd: panelReserve,
    rangeExtractor,
  });
  const windowVirtualizer = useWindowVirtualizer({
    enabled: compact,
    count: entries.length,
    estimateSize: () => rowHeight,
    overscan: 8,
    scrollMargin: listOffset,
    rangeExtractor,
  });
  const virtualizer = compact ? windowVirtualizer : boxVirtualizer;
  // Al cambiar la escala (cruzar un breakpoint) las filas ya medidas se recalculan.
  useEffect(() => {
    virtualizer.measure();
  }, [virtualizer, rowHeight]);
  const items = virtualizer.getVirtualItems();
  const lastVisible = items.length ? (items[items.length - 1]?.index ?? -1) : -1;

  useEffect(() => {
    if (
      lastVisible >= 0 &&
      lastVisible >= entries.length - 1 - PREFETCH_ROWS &&
      hasNextPage &&
      !isFetchingNextPage
    ) {
      fetchNextPage();
    }
  }, [lastVisible, entries.length, hasNextPage, isFetchingNextPage, fetchNextPage]);

  // Foco pedido desde fuera: en cuanto la ruta está cargada, se enfoca su fila.
  useEffect(() => {
    if (!focusPath) return;
    const index = entries.findIndex((entry) => entry.path === focusPath);
    if (index < 0) return;
    onFocusHandled?.();
    anchorRef.current = index;
    virtualizer.scrollToIndex(index);
    if (index === activeIndex) {
      scrollRef.current?.querySelector<HTMLElement>(`[data-index="${index}"]`)?.focus();
    } else {
      focusPending.current = index;
      setFocusIndex(index);
    }
  }, [focusPath, entries, activeIndex, virtualizer, onFocusHandled]);

  // Solo se enfoca la fila pedida: la activa también cambia sola si la lista crece
  // o encoge, y en ese mismo render aún no es la pedida.
  useEffect(() => {
    if (focusPending.current !== activeIndex) return;
    focusPending.current = null;
    scrollRef.current?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`)?.focus();
  }, [activeIndex]);

  const table = useReactTable({
    data: entries,
    columns,
    getCoreRowModel: getCoreRowModel(),
    getRowId: (entry) => entry.path,
    manualSorting: true,
    state: { sorting: [{ id: sort, desc: order === "desc" }] },
  });
  const rows = table.getRowModel().rows;

  const selectable = useMemo(() => entries.filter((entry) => !entry.disabled), [entries]);
  const selectedCount = selectable.filter((entry) => selection.has(entry.path)).length;
  const allSelected = selectable.length > 0 && selectedCount === selectable.length;

  const selectAllRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = selectedCount > 0 && !allSelected;
    }
  }, [selectedCount, allSelected]);

  function selectAll(select: boolean) {
    onSelectionChange(select ? new Set(selectable.map((entry) => entry.path)) : new Set());
  }

  function toggle(index: number) {
    const entry = entries[index];
    if (!entry || entry.disabled) return;
    const next = new Set(selection);
    if (next.has(entry.path)) next.delete(entry.path);
    else next.add(entry.path);
    anchorRef.current = index;
    onSelectionChange(next);
  }

  /** Deja seleccionada solo esa fila (ninguna si es un enlace no disponible). */
  function selectOnly(index: number) {
    const entry = entries[index];
    if (!entry) return;
    anchorRef.current = index;
    onSelectionChange(entry.disabled ? new Set() : new Set([entry.path]));
  }

  function selectRange(index: number, additive: boolean) {
    const anchor = anchorRef.current ?? index;
    const [from, to] = anchor <= index ? [anchor, index] : [index, anchor];
    const next = additive ? new Set(selection) : new Set<string>();
    for (const entry of entries.slice(from, to + 1)) {
      if (!entry.disabled) next.add(entry.path);
    }
    onSelectionChange(next);
  }

  function moveFocus(index: number, mode: MoveMode) {
    if (entries.length === 0) return;
    const target = Math.max(0, Math.min(entries.length - 1, index));
    if (mode === "extend") {
      // Sin ancla, el rango empieza en la fila que tenía el foco.
      if (anchorRef.current === null) anchorRef.current = activeIndex;
      selectRange(target, false);
    } else if (mode === "select") {
      selectOnly(target);
    }
    focusPending.current = target;
    setFocusIndex(target);
    virtualizer.scrollToIndex(target);
    if (target === activeIndex) {
      focusPending.current = null;
      scrollRef.current?.querySelector<HTMLElement>(`[data-index="${target}"]`)?.focus();
    }
  }

  /**
   * Abre el menú contextual sobre una fila, en el punto del puntero o (sin
   * `point`, desde el teclado) bajo la fila, tras la casilla. Devuelve false si
   * no hay menú (móvil o enlace no disponible): queda el del navegador.
   */
  function openContextMenu(index: number, row: HTMLElement, point?: MenuPoint): boolean {
    const entry = entries[index];
    if (!onRowContextMenu || !entry || entry.disabled) return false;
    setFocusIndex(index);
    if (!selection.has(entry.path)) selectOnly(index);
    const rect = row.getBoundingClientRect();
    // Desde el teclado, tras la celda de la casilla.
    const checkbox = row.querySelector('[role="gridcell"]')?.getBoundingClientRect();
    const offset = point
      ? { x: point.x - rect.left, y: point.y - rect.top }
      : { x: checkbox ? checkbox.right - rect.left : 0, y: rect.height };
    onRowContextMenu(entry, offset, row);
    return true;
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    // Solo las filas: los botones de cabecera y las casillas conservan su teclado.
    if (!(event.target instanceof HTMLElement) || !event.target.hasAttribute("data-index")) return;
    if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
      if (openContextMenu(Number(event.target.dataset.index), event.target)) {
        event.preventDefault();
      }
      return;
    }
    const visible = compact
      ? window.innerHeight
      : (scrollRef.current?.clientHeight ?? 0) - headerHeight;
    const visibleRows = Math.max(1, Math.floor(visible / rowHeight));
    const mode = moveMode(event);
    switch (event.key) {
      case "ArrowDown":
        moveFocus(activeIndex + 1, mode);
        break;
      case "ArrowUp":
        moveFocus(activeIndex - 1, mode);
        break;
      case "PageDown":
        moveFocus(activeIndex + visibleRows, mode);
        break;
      case "PageUp":
        moveFocus(activeIndex - visibleRows, mode);
        break;
      case "Home":
        moveFocus(0, mode);
        break;
      case "End":
        moveFocus(entries.length - 1, mode);
        break;
      case " ":
        toggle(activeIndex);
        break;
      case "Enter": {
        const entry = entries[activeIndex];
        if (entry && !entry.disabled) onOpen(entry);
        break;
      }
      case "Escape":
        if (selection.size === 0) return;
        onSelectionChange(new Set());
        break;
      case "F2":
      case "Delete": {
        // La fila que recibe la tecla (aunque el estado del foco aún no se haya actualizado).
        const entry = entries[Number(event.target.dataset.index)];
        if (!onKeyCommand || !entry) return;
        onKeyCommand(event.key === "F2" ? "rename" : "delete", entry);
        break;
      }
      case "a":
      case "A":
        if (!(event.ctrlKey || event.metaKey)) return;
        selectAll(true);
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  // Pulsación larga (móvil): un temporizador por gesto; se cancela al soltar,
  // al cancelar el puntero o al desplazar el dedo.
  const press = useRef<{ timer: number; x: number; y: number } | null>(null);
  const suppressClick = useRef(false);

  function cancelPress() {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>, index: number) {
    if (!compact || event.button > 0) return;
    cancelPress();
    const timer = window.setTimeout(() => {
      suppressClick.current = true;
      press.current = null;
      setFocusIndex(index);
      toggle(index);
    }, LONG_PRESS_MS);
    press.current = { timer, x: event.clientX, y: event.clientY };
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const current = press.current;
    if (!current) return;
    if (
      Math.abs(event.clientX - current.x) > LONG_PRESS_TOLERANCE ||
      Math.abs(event.clientY - current.y) > LONG_PRESS_TOLERANCE
    ) {
      cancelPress();
    }
  }

  useEffect(() => cancelPress, []);

  function onRowClick(event: MouseEvent<HTMLDivElement>, index: number) {
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    const entry = entries[index];
    if (!entry) return;
    setFocusIndex(index);
    if (entry.disabled) return;
    if (event.shiftKey) {
      selectRange(index, event.ctrlKey || event.metaKey);
    } else if (event.ctrlKey || event.metaKey) {
      toggle(index);
    } else if (compact) {
      // En móvil, un toque abre; con una selección en curso, alterna.
      if (selection.size > 0) toggle(index);
      else onOpen(entry);
    } else {
      selectOnly(index);
    }
  }

  const headers = table.getHeaderGroups()[0]?.headers ?? [];
  const rowCount = total + (compact ? 0 : 1);

  return (
    <div
      ref={scrollRef}
      className={`relative rounded-lg border border-line bg-surface ${compact ? "" : "overflow-auto"}`}
      style={compact ? undefined : { maxHeight }}
    >
      <span id={disabledHintId} hidden>
        Enlace no disponible
      </span>
      <div
        role="grid"
        aria-label={label}
        aria-rowcount={rowCount}
        aria-colcount={compact ? (onRowMenu ? 3 : 2) : 5}
        aria-multiselectable="true"
        onKeyDown={onKeyDown}
        className={compact ? "" : "min-w-[41rem]"}
      >
        {!compact && (
          <div role="rowgroup" className="sticky top-0 z-10 bg-surface">
            <div
              role="row"
              aria-rowindex={1}
              className={`${COLUMNS_CLASS} h-row border-b border-line text-sm font-medium`}
            >
              <div role="columnheader" className="flex self-stretch">
                <label
                  className={`flex flex-1 items-center justify-center ${
                    selectable.length === 0 ? "cursor-not-allowed" : "cursor-pointer"
                  }`}
                >
                  <input
                    ref={selectAllRef}
                    type="checkbox"
                    className="size-4 accent-accent"
                    aria-label="Seleccionar todo lo cargado"
                    checked={allSelected}
                    disabled={selectable.length === 0}
                    onChange={(event) => selectAll(event.target.checked)}
                  />
                </label>
              </div>
              {headers.map((header) => {
                const key = header.column.id as SortKey;
                const active = sort === key;
                const Icon = !active ? ArrowUpDown : order === "asc" ? ArrowUp : ArrowDown;
                return (
                  <div
                    key={header.id}
                    role="columnheader"
                    aria-sort={active ? (order === "asc" ? "ascending" : "descending") : "none"}
                    className="px-2"
                  >
                    <button
                      type="button"
                      onClick={() => onSort(key)}
                      className="inline-flex min-h-10 items-center gap-1 rounded-sm px-1 text-left hover:text-accent"
                    >
                      {flexRender(header.column.columnDef.header, header.getContext())}
                      <Icon
                        aria-hidden="true"
                        className={`size-4 ${active ? "text-accent" : "text-muted"}`}
                      />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
        <div
          ref={bodyRef}
          role="rowgroup"
          className="relative"
          style={{ height: virtualizer.getTotalSize() }}
        >
          {items.map((item) => {
            const row = rows[item.index];
            const entry = entries[item.index];
            if (!row || !entry) return null;
            const selected = selection.has(entry.path);
            const focused = item.index === activeIndex;
            const highlighted = !selected && entry.path === highlightPath;
            return (
              <div
                key={row.id}
                role="row"
                data-index={item.index}
                data-highlighted={highlighted || undefined}
                aria-rowindex={item.index + (compact ? 1 : 2)}
                aria-selected={entry.disabled ? undefined : selected}
                aria-disabled={entry.disabled || undefined}
                aria-describedby={entry.disabled ? disabledHintId : undefined}
                title={entry.disabled ? "Enlace no disponible" : undefined}
                tabIndex={focused ? 0 : -1}
                onFocus={() => {
                  if (!focused) setFocusIndex(item.index);
                }}
                onClick={(event) => onRowClick(event, item.index)}
                onDoubleClick={() => {
                  if (!compact && !entry.disabled) onOpen(entry);
                }}
                onPointerDown={(event) => onPointerDown(event, item.index)}
                onPointerMove={onPointerMove}
                onPointerUp={cancelPress}
                onPointerCancel={cancelPress}
                onPointerLeave={cancelPress}
                onContextMenu={(event) => {
                  // Móvil: la pulsación larga no debe sacar el menú del sistema.
                  if (compact) {
                    event.preventDefault();
                    return;
                  }
                  // Desde el teclado algunos navegadores dan coordenadas fuera de
                  // la fila: entonces se abre bajo ella.
                  const rect = event.currentTarget.getBoundingClientRect();
                  const { clientX: x, clientY: y } = event;
                  const inside =
                    x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
                  if (openContextMenu(item.index, event.currentTarget, inside ? { x, y } : undefined)) {
                    event.preventDefault();
                  }
                }}
                className={`absolute left-0 top-0 w-full select-none border-b border-line text-sm outline-offset-[-2px] transition-colors duration-150 ${
                  compact ? "flex items-center" : COLUMNS_CLASS
                } ${
                  // Selección: fondo y barra de acento a la izquierda (el fondo solo
                  // no se distinguía, 1.1:1); el paso del ratón, un tono neutro (§74).
                  selected || highlighted
                    ? "bg-selection shadow-[inset_3px_0_0_var(--color-accent)]"
                    : "hover:bg-fg/4"
                } ${
                  entry.disabled ? "cursor-not-allowed opacity-50" : "cursor-default"
                }`}
                style={{
                  height: item.size,
                  transform: `translateY(${item.start - virtualizer.options.scrollMargin}px)`,
                }}
              >
                <div role="gridcell" className="flex w-12 shrink-0 self-stretch">
                  {/* Toda la celda marca la casilla (área táctil de 48 px). */}
                  <label
                    onClick={stop}
                    onDoubleClick={stop}
                    onPointerDown={stop}
                    className={`flex flex-1 items-center justify-center ${
                      entry.disabled ? "cursor-not-allowed" : "cursor-pointer"
                    }`}
                  >
                    <input
                      type="checkbox"
                      tabIndex={-1}
                      className="size-4 accent-accent"
                      aria-label={`Seleccionar ${entry.name}`}
                      checked={selected}
                      disabled={entry.disabled}
                      onClick={stop}
                      onChange={(event) => {
                        setFocusIndex(item.index);
                        if ((event.nativeEvent as globalThis.MouseEvent).shiftKey) {
                          selectRange(item.index, true);
                        } else {
                          toggle(item.index);
                        }
                      }}
                    />
                  </label>
                </div>
                {compact ? (
                  <div role="gridcell" className="flex min-w-0 flex-1 items-center gap-3 pr-3">
                    <EntryIcon entry={entry} />
                    <div className="min-w-0">
                      <p className="truncate font-medium">{entry.name}</p>
                      <p className="truncate text-xs text-muted">
                        {entry.disabled
                          ? "Enlace no disponible"
                          : entry.kind === "dir"
                            ? `Carpeta · ${dateText(entry)}`
                            : `${sizeText(entry)} · ${dateText(entry)}`}
                      </p>
                    </div>
                  </div>
                ) : (
                  row.getVisibleCells().map((cell) => (
                    <div key={cell.id} role="gridcell" className="min-w-0 truncate px-3">
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </div>
                  ))
                )}
                {compact && onRowMenu && (
                  <div role="gridcell" className="flex shrink-0 items-center pr-1">
                    <button
                      type="button"
                      tabIndex={focused ? 0 : -1}
                      aria-haspopup="menu"
                      aria-label={`Acciones de ${entry.name}`}
                      disabled={entry.disabled}
                      onPointerDown={stop}
                      onClick={(event) => {
                        event.stopPropagation();
                        setFocusIndex(item.index);
                        onRowMenu(entry, event.currentTarget);
                      }}
                      className="inline-flex size-11 items-center justify-center rounded-sm text-muted hover:bg-selection hover:text-fg disabled:opacity-40"
                    >
                      <Ellipsis aria-hidden="true" className="size-5" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      {isFetchingNextPage && (
        <p role="status" className="px-4 py-3 text-sm text-muted">
          Cargando más elementos…
        </p>
      )}
    </div>
  );
}
