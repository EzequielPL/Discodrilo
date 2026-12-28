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
import { HEADING_REM } from "./FolderCards";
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

/**
 * Ancho mínimo de la tabla: la suma de sus columnas. Si la caja (`@container`) es más
 * estrecha se oculta «Tipo», que ya lo dicen el icono y la extensión (ADR 0027 §107).
 */
export const TABLE_MIN_WIDTH = "min-w-[41rem] @max-[41rem]:min-w-[29rem]";
const NARROW_HIDDEN = "@max-[41rem]:hidden";
const FILE_TRACKS = `${TABLE_MIN_WIDTH} grid-cols-[3rem_minmax(12rem,1fr)_10rem_6rem_10rem] @max-[41rem]:grid-cols-[3rem_minmax(10rem,1fr)_6rem_10rem]`;
/** «Modificado» mide lo mismo que en la de archivos: queda una debajo de la otra. */
const FOLDER_TRACKS = "grid-cols-[minmax(0,1fr)_10rem]";

const column = createColumnHelper<Entry>();

const fileColumns = [
  column.accessor("name", {
    id: "name",
    header: "Nombre",
    cell: (info) => (
      <span className="flex min-w-0 items-center gap-3">
        <EntryIcon entry={info.row.original} selected={info.row.getIsSelected()} />
        <span className="truncate" title={info.getValue()}>
          {info.getValue()}
        </span>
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
/** El tipo de una carpeta ya lo dice la tabla, y no tiene tamaño (ADR 0027 §109). */
const folderColumns = fileColumns.filter(({ id }) => id === "name" || id === "modified");

interface EntryGridProps {
  label: string;
  /** De qué es la tabla: la de carpetas no lleva casillas, tipo ni tamaño. */
  content: "folders" | "files";
  /** Entradas del listado que van en la tabla. */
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
 * Tabla virtualizada de carpetas o de archivos, con semántica de rejilla (role="grid").
 * La selección y el teclado son los de useEntryList. Los archivos se marcan además
 * con su casilla (vale toda la celda), alternativa accesible a la pulsación larga;
 * las carpetas no la tienen: seleccionadas, cambian su icono por la Marca.
 */
export function EntryGrid({
  label,
  content,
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
  const checkboxes = content === "files";
  const zone = checkboxes ? "rows" : "cards";
  const active = checkboxes ? list.activeRow : list.activeCard;
  const bodyRef = useRef<HTMLDivElement>(null);
  const virtualizer = useListVirtualizer({
    compact,
    box,
    bodyRef,
    count: entries.length,
    size: rowPx(rem, compact),
    active: active - first,
    // Sobre la de carpetas, además, su encabezado.
    paddingStart: headerPx(rem) + (checkboxes ? 0 : Math.round(HEADING_REM * rem)),
  });
  useEffect(() => {
    const target = scrollers.current;
    target[zone] = (index) => virtualizer.scrollToIndex(index - first);
    return () => {
      target[zone] = undefined;
    };
  }, [scrollers, virtualizer, first, zone]);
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
    columns: checkboxes ? fileColumns : folderColumns,
    getCoreRowModel: getCoreRowModel(),
    getRowId: (entry) => entry.path,
    manualSorting: true,
    state: { sorting: [{ id: sort, desc: order === "desc" }], rowSelection },
  });
  const rows = table.getRowModel().rows;

  // Lo que marca la casilla de la cabecera de los archivos.
  const files = useMemo(() => entries.filter((entry) => !entry.disabled), [entries]);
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
  const columnCount = (compact ? (onRowMenu ? 2 : 1) : headers.length) + (checkboxes ? 1 : 0);
  const columnsClass = `grid items-center ${checkboxes ? FILE_TRACKS : FOLDER_TRACKS}`;

  return (
    <div
      role="grid"
      aria-label={label}
      aria-rowcount={rowCount}
      aria-colcount={columnCount}
      aria-multiselectable="true"
      onKeyDown={list.onKeyDown}
      className={compact || !checkboxes ? "" : TABLE_MIN_WIDTH}
    >
      {!compact && (
        // Un píxel por encima: con la pantalla al 125 o 150 % asomaba la fila de debajo.
        <div role="rowgroup" className="sticky -top-px z-10 bg-surface">
          <div
            role="row"
            aria-rowindex={1}
            onContextMenu={onHeaderContextMenu}
            className={`${columnsClass} h-row border-b border-line text-sm font-medium`}
          >
            {checkboxes && (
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
            )}
            {headers.map((header) => {
              const key = header.column.id as SortKey;
              const active = sort === key;
              const Icon = !active ? ArrowUpDown : order === "asc" ? ArrowUp : ArrowDown;
              return (
                <div
                  key={header.id}
                  role="columnheader"
                  aria-sort={active ? (order === "asc" ? "ascending" : "descending") : "none"}
                  className={`px-2 ${checkboxes ? "" : "first:pl-3"} ${
                    key === "kind" ? NARROW_HIDDEN : ""
                  }`}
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
              className={`absolute left-0 top-0 w-full select-none border-b border-line text-sm outline-offset-[-2px]! transition-colors duration-150 ${
                compact ? "flex items-center" : columnsClass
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
              {checkboxes && (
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
                        list.setFocusIndex(index);
                        if ((event.nativeEvent as globalThis.MouseEvent).shiftKey) {
                          list.selectRange(index, true);
                        } else {
                          list.toggle(index);
                        }
                      }}
                    />
                  </label>
                </div>
              )}
              {compact ? (
                <div
                  role="gridcell"
                  className={`flex min-w-0 flex-1 items-center gap-3 pr-3 ${checkboxes ? "" : "pl-4"}`}
                >
                  <EntryIcon entry={entry} selected={selected} />
                  <div className="min-w-0">
                    <p className="truncate font-medium">{entry.name}</p>
                    <p className="truncate text-xs text-muted">
                      {entry.disabled
                        ? "Enlace no disponible"
                        : checkboxes
                          ? `${sizeText(entry)} · ${dateText(entry)}`
                          : dateText(entry)}
                    </p>
                  </div>
                </div>
              ) : (
                row.getVisibleCells().map((cell) => (
                  <div
                    key={cell.id}
                    role="gridcell"
                    className={`min-w-0 truncate px-3 ${checkboxes ? "" : "first:pl-4"} ${
                      cell.column.id === "kind" ? NARROW_HIDDEN : ""
                    }`}
                  >
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </div>
                ))
              )}
              {compact && onRowMenu && (
                <div role="gridcell" className="flex shrink-0 items-center pr-1">
                  <RowMenuButton
                    entry={entry}
                    tabIndex={index === active ? 0 : -1}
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
