import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  useReactTable,
} from "@tanstack/react-table";
import { defaultRangeExtractor, useVirtualizer, type Range } from "@tanstack/react-virtual";
import { ArrowDown, ArrowUp, ArrowUpDown, Ellipsis } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from "react";
import type { Entry, SortKey, SortOrder } from "@/types/api";
import { dateText, kindLabel, sizeText } from "./describe";
import { EntryIcon } from "./EntryIcon";

/** Alto de fila del sistema visual (DESIGN_SYSTEM: filas 48px). */
export const ROW_HEIGHT = 48;
const COMPACT_ROW_HEIGHT = 60;
const LONG_PRESS_MS = 500;
const LONG_PRESS_TOLERANCE = 10;
/** Filas que faltan por ver cuando se pide la página siguiente. */
const PREFETCH_ROWS = 20;

const COLUMNS_CLASS =
  "grid grid-cols-[3rem_minmax(12rem,1fr)_10rem_7rem_11rem] items-center min-w-[44rem]";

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
  /** Ruta que debe recibir el foco cuando aparezca en el listado (p. ej. una carpeta nueva). */
  focusPath?: string | null;
  onFocusHandled?: () => void;
}

/**
 * Listado virtualizado de una carpeta con semántica de rejilla (role="grid"):
 * flechas, Inicio/Fin, Espacio (seleccionar), Intro (abrir), Ctrl+A y Escape.
 * Selección con casilla, clic, Mayús+clic (rango), Ctrl/Cmd+clic y, en móvil,
 * pulsación larga; la casilla es la alternativa accesible a esta última.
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
  focusPath = null,
  onFocusHandled,
}: EntryGridProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const headerHeight = compact ? 0 : ROW_HEIGHT;
  const rowHeight = compact ? COMPACT_ROW_HEIGHT : ROW_HEIGHT;
  const disabledHintId = useId();

  const [focusIndex, setFocusIndex] = useState(0);
  const activeIndex = Math.min(focusIndex, Math.max(entries.length - 1, 0));
  const anchorRef = useRef<number | null>(null);
  const focusPending = useRef(false);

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

  const virtualizer = useVirtualizer({
    count: entries.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 8,
    scrollMargin: headerHeight,
    rangeExtractor,
  });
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
    virtualizer.scrollToIndex(index);
    if (index === activeIndex) {
      scrollRef.current?.querySelector<HTMLElement>(`[data-index="${index}"]`)?.focus();
    } else {
      focusPending.current = true;
      setFocusIndex(index);
    }
  }, [focusPath, entries, activeIndex, virtualizer, onFocusHandled]);

  useEffect(() => {
    if (!focusPending.current) return;
    focusPending.current = false;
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

  function selectOnly(index: number) {
    const entry = entries[index];
    if (!entry || entry.disabled) return;
    anchorRef.current = index;
    onSelectionChange(new Set([entry.path]));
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

  function moveFocus(index: number, extend: boolean) {
    if (entries.length === 0) return;
    const target = Math.max(0, Math.min(entries.length - 1, index));
    if (extend) selectRange(target, false);
    focusPending.current = true;
    setFocusIndex(target);
    virtualizer.scrollToIndex(target);
    if (target === activeIndex) {
      focusPending.current = false;
      scrollRef.current?.querySelector<HTMLElement>(`[data-index="${target}"]`)?.focus();
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    // Solo las filas: los botones de cabecera y las casillas conservan su teclado.
    if (!(event.target instanceof HTMLElement) || !event.target.hasAttribute("data-index")) return;
    const visibleRows = Math.max(1, Math.floor((scrollRef.current?.clientHeight ?? 0) / rowHeight));
    switch (event.key) {
      case "ArrowDown":
        moveFocus(activeIndex + 1, event.shiftKey);
        break;
      case "ArrowUp":
        moveFocus(activeIndex - 1, event.shiftKey);
        break;
      case "PageDown":
        moveFocus(activeIndex + visibleRows, event.shiftKey);
        break;
      case "PageUp":
        moveFocus(activeIndex - visibleRows, event.shiftKey);
        break;
      case "Home":
        moveFocus(0, event.shiftKey);
        break;
      case "End":
        moveFocus(entries.length - 1, event.shiftKey);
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
      className="relative h-[calc(100dvh-22rem)] min-h-72 overflow-auto rounded-lg border border-line bg-surface"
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
        className={compact ? "" : "min-w-[44rem]"}
      >
        {!compact && (
          <div role="rowgroup" className="sticky top-0 z-10 bg-surface">
            <div
              role="row"
              aria-rowindex={1}
              className={`${COLUMNS_CLASS} h-row border-b border-line text-sm font-medium`}
            >
              <div role="columnheader" className="flex justify-center">
                <input
                  ref={selectAllRef}
                  type="checkbox"
                  className="size-4 accent-accent"
                  aria-label="Seleccionar todo lo cargado"
                  checked={allSelected}
                  disabled={selectable.length === 0}
                  onChange={(event) => selectAll(event.target.checked)}
                />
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
            return (
              <div
                key={row.id}
                role="row"
                data-index={item.index}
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
                  if (compact) event.preventDefault();
                }}
                className={`absolute left-0 top-0 w-full select-none border-b border-line text-sm outline-offset-[-2px] ${
                  compact ? "flex items-center" : COLUMNS_CLASS
                } ${selected ? "bg-selection" : "hover:bg-selection/60"} ${
                  entry.disabled ? "cursor-not-allowed opacity-50" : "cursor-default"
                }`}
                style={{
                  height: item.size,
                  transform: `translateY(${item.start - virtualizer.options.scrollMargin}px)`,
                }}
              >
                <div role="gridcell" className="flex w-12 shrink-0 justify-center">
                  <input
                    type="checkbox"
                    tabIndex={-1}
                    className="size-4 accent-accent"
                    aria-label={`Seleccionar ${entry.name}`}
                    checked={selected}
                    disabled={entry.disabled}
                    onClick={(event) => event.stopPropagation()}
                    onChange={(event) => {
                      setFocusIndex(item.index);
                      if ((event.nativeEvent as globalThis.MouseEvent).shiftKey) {
                        selectRange(item.index, true);
                      } else {
                        toggle(item.index);
                      }
                    }}
                  />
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
                      onPointerDown={(event) => event.stopPropagation()}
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
