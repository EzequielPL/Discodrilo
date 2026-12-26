import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  useReactTable,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { useEffect, useMemo, useRef, type MouseEvent, type RefObject } from "react";
import type { Entry, SortKey, SortOrder } from "@/types/api";
import { dateText, kindLabel, sizeText } from "./describe";
import { EntryIcon } from "./EntryIcon";
import { RowMenuButton } from "./RowMenuButton";
import { stop, type EntryList, type Scrollers } from "./useEntryList";
import { useListVirtualizer } from "./useListVirtualizer";

/**
 * Medidas en rem (como el CSS): alto de fila del sistema visual (`h-row`, 3rem
 * = 48 px a escala 1) y fila de móvil. Se pasan a px con el tamaño real de 1rem,
 * que crece en escritorio (ADR 0027 §50): así la fila virtual mide lo mismo que la
 * cabecera.
 */
const ROW_REM = 3;
const COMPACT_ROW_REM = 3.75;
/** Filas que faltan por ver cuando se pide la página siguiente. */
const PREFETCH_ROWS = 20;

/** Alto de la cabecera de columnas en px. */
export function headerPx(rem: number): number {
  return Math.round(ROW_REM * rem);
}

/** Alto de una fila en px. */
export function rowPx(rem: number, compact: boolean): number {
  return Math.round((compact ? COMPACT_ROW_REM : ROW_REM) * rem);
}

const COLUMNS_CLASS =
  "grid grid-cols-[3rem_minmax(12rem,1fr)_10rem_6rem_10rem] items-center min-w-[41rem]";

const column = createColumnHelper<Entry>();

const columns = [
  column.accessor("name", {
    id: "name",
    header: "Nombre",
    cell: (info) => (
      <span className="flex min-w-0 items-center gap-3">
        <EntryIcon entry={info.row.original} selected={info.row.getIsSelected()} />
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
  /** Entradas del listado que van en la tabla: todas o, bajo las tarjetas, los archivos. */
  entries: Entry[];
  /** Posición en el listado de la primera fila. */
  first: number;
  /** Filas de la carpeta completa. */
  total: number;
  selection: ReadonlySet<string>;
  onSelectionChange: (next: Set<string>) => void;
  highlightPath: string | null;
  sort: SortKey;
  order: SortOrder;
  onSort: (key: SortKey) => void;
  compact: boolean;
  rem: number;
  box: HTMLElement | null;
  list: EntryList;
  scrollers: RefObject<Scrollers>;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  fetchNextPage: () => void;
  /** Botón «⋯» de cada fila en móvil (menú por elemento). */
  onRowMenu?: (entry: Entry, button: HTMLElement) => void;
  /** Clic derecho sobre la cabecera de columnas (ADR 0027 §94). */
  onHeaderContextMenu?: (event: MouseEvent<HTMLElement>) => void;
}

/**
 * Tabla virtualizada de un listado, con semántica de rejilla (role="grid"). La
 * selección y el teclado son los de useEntryList. Los archivos se marcan además
 * con su casilla (vale toda la celda), alternativa accesible a la pulsación larga;
 * las carpetas no la tienen: seleccionadas, cambian su icono por la Marca.
 */
export function EntryGrid({
  label,
  entries,
  first,
  total,
  selection,
  onSelectionChange,
  highlightPath,
  sort,
  order,
  onSort,
  compact,
  rem,
  box,
  list,
  scrollers,
  hasNextPage,
  isFetchingNextPage,
  fetchNextPage,
  onRowMenu,
  onHeaderContextMenu,
}: EntryGridProps) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const virtualizer = useListVirtualizer({
    compact,
    box,
    bodyRef,
    count: entries.length,
    size: rowPx(rem, compact),
    active: list.activeRow - first,
    paddingStart: headerPx(rem),
  });
  useEffect(() => {
    const target = scrollers.current;
    target.rows = (index) => virtualizer.scrollToIndex(index - first);
    return () => {
      target.rows = undefined;
    };
  }, [scrollers, virtualizer, first]);
  useEffect(() => list.settleFocus());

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

  const rowSelection = useMemo(
    () => Object.fromEntries([...selection].map((path) => [path, true])),
    [selection],
  );
  const table = useReactTable({
    data: entries,
    columns,
    getCoreRowModel: getCoreRowModel(),
    getRowId: (entry) => entry.path,
    manualSorting: true,
    state: { sorting: [{ id: sort, desc: order === "desc" }], rowSelection },
  });
  const rows = table.getRowModel().rows;

  // La casilla de la cabecera marca lo que tiene casilla: los archivos.
  const files = useMemo(
    () => entries.filter((entry) => entry.kind !== "dir" && !entry.disabled),
    [entries],
  );
  const selectedCount = files.filter((entry) => selection.has(entry.path)).length;
  const allSelected = files.length > 0 && selectedCount === files.length;

  const selectAllRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = selectedCount > 0 && !allSelected;
    }
  }, [selectedCount, allSelected]);

  /** Añade o quita todos los archivos; las carpetas seleccionadas se quedan como estaban. */
  function selectFiles(select: boolean) {
    const next = new Set(selection);
    for (const { path } of files) {
      if (select) next.add(path);
      else next.delete(path);
    }
    onSelectionChange(next);
  }

  const headers = table.getHeaderGroups()[0]?.headers ?? [];
  const rowCount = total + (compact ? 0 : 1);

  return (
    <div
      role="grid"
      aria-label={label}
      aria-rowcount={rowCount}
      aria-colcount={compact ? (onRowMenu ? 3 : 2) : 5}
      aria-multiselectable="true"
      onKeyDown={list.onKeyDown}
      className={compact ? "" : "min-w-[41rem]"}
    >
      {!compact && (
        <div role="rowgroup" className="sticky top-0 z-10 bg-surface">
          <div
            role="row"
            aria-rowindex={1}
            onContextMenu={onHeaderContextMenu}
            className={`${COLUMNS_CLASS} h-row border-b border-line text-sm font-medium`}
          >
            <div role="columnheader" className="flex self-stretch">
              <label
                className={`flex flex-1 items-center justify-center ${
                  files.length === 0 ? "cursor-not-allowed" : "cursor-pointer"
                }`}
              >
                <input
                  ref={selectAllRef}
                  type="checkbox"
                  className="size-4 accent-accent"
                  aria-label={
                    hasNextPage ? "Seleccionar los archivos cargados" : "Seleccionar todos los archivos"
                  }
                  checked={allSelected}
                  disabled={files.length === 0}
                  onChange={(event) => selectFiles(event.target.checked)}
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
          const index = first + item.index;
          const highlighted = !selected && entry.path === highlightPath;
          return (
            <div
              key={row.id}
              {...list.rowProps(index, entry)}
              data-highlighted={highlighted || undefined}
              aria-rowindex={item.index + (compact ? 1 : 2)}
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
                {/* Toda la celda marca la casilla (área táctil de 48 px). Las carpetas no la
                    tienen: en su sitio, un clic normal. */}
                {entry.kind !== "dir" && (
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
                        list.setFocusIndex(index);
                        if ((event.nativeEvent as globalThis.MouseEvent).shiftKey) {
                          list.selectRange(index, true);
                        } else {
                          list.toggle(index);
                        }
                      }}
                    />
                  </label>
                )}
              </div>
              {compact ? (
                <div role="gridcell" className="flex min-w-0 flex-1 items-center gap-3 pr-3">
                  <EntryIcon entry={entry} selected={selected} />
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
                  <RowMenuButton
                    entry={entry}
                    tabIndex={index === list.activeRow ? 0 : -1}
                    onOpen={(button) => {
                      list.setFocusIndex(index);
                      onRowMenu(entry, button);
                    }}
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
