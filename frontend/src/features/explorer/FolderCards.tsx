import { useEffect, useLayoutEffect, useState, type RefObject } from "react";
import type { Entry } from "@/types/api";
import { dayText } from "./describe";
import { EntryIcon } from "./EntryIcon";
import { EntryName } from "./EntryName";
import { RowMenuButton } from "./RowMenuButton";
import type { EntryList, Scrollers } from "./useEntryList";
import { useListVirtualizer } from "./useListVirtualizer";

/** Medidas en rem, como las de la tabla (ver EntryGrid): alto, separación y ancho mínimo. */
const CARD_REM = 4;
const GAP_REM = 0.75;
const MIN_CARD_REM = 11;
const MAX_COLUMNS = 4;
/** El encabezado «Carpetas» y su margen: se ve al subir a la primera línea. */
export const HEADING_REM = 1.75;
/** Dos líneas y el borde de la tercera, que avisa de que hay más. */
const TWO_LINES = "max-h-40 overflow-y-auto scrollbar-quiet";
/** Líneas que faltan por ver cuando se pide la página siguiente. */
const PREFETCH_LINES = 5;

/** Alto de una línea de tarjetas con su separación, en px. */
export function cardLinePx(rem: number): number {
  return Math.round((CARD_REM + GAP_REM) * rem);
}

/** Columnas que caben en el ancho de la rejilla: dos en móvil y hasta cuatro en escritorio. */
export function useCardColumns(
  ref: RefObject<HTMLElement | null>,
  compact: boolean,
  rem: number,
  present: boolean,
): number {
  const [columns, setColumns] = useState(MAX_COLUMNS);
  useLayoutEffect(() => {
    const grid = ref.current;
    if (compact || !grid) return;
    function measure() {
      const width = grid?.clientWidth ?? 0;
      if (width === 0) return;
      const fit = Math.floor((width + GAP_REM * rem) / ((MIN_CARD_REM + GAP_REM) * rem));
      setColumns(Math.max(2, Math.min(MAX_COLUMNS, fit)));
    }
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(grid);
    return () => observer.disconnect();
  }, [ref, compact, rem, present]);
  return compact ? 2 : columns;
}

interface FolderCardsProps {
  label: string;
  /** Carpetas a la vista: las primeras del listado. */
  folders: Entry[];
  /** Carpetas del listado completo. */
  total: number;
  /** Todas a la vista: pueden ser miles y solo se pintan las líneas visibles. */
  expanded: boolean;
  /** Se ven dos líneas y el resto se desplaza dentro (ventanas bajas, ADR 0027 §151). */
  scrolls: boolean;
  selection: ReadonlySet<string>;
  highlightPath: string | null;
  compact: boolean;
  columns: number;
  rem: number;
  box: HTMLElement | null;
  /** Hueco para los avisos al final del listado. */
  room: number;
  gridRef: RefObject<HTMLDivElement | null>;
  list: EntryList;
  scrollers: RefObject<Scrollers>;
  onRowMenu?: (entry: Entry, button: HTMLElement) => void;
  /** Lo que sigue por cargar llega detrás de estas tarjetas; sin ello, no se pide aquí. */
  loadMore?: () => void;
}

/**
 * Carpetas en tarjetas. Es otra rejilla (role="grid") con una fila por carpeta: así
 * comparte con la tabla selección, teclado y menús (useEntryList). Las tarjetas van
 * colocadas una a una, y no por líneas, para que cambiar de columnas o añadir una
 * carpeta no las vuelva a crear ni pierdan el foco.
 */
export function FolderCards({
  label,
  folders,
  total,
  expanded,
  scrolls,
  selection,
  highlightPath,
  compact,
  columns,
  rem,
  box,
  room,
  gridRef,
  list,
  scrollers,
  onRowMenu,
  loadMore,
}: FolderCardsProps) {
  const linePx = cardLinePx(rem);
  const lines = Math.ceil(folders.length / columns);
  const virtualizer = useListVirtualizer({
    compact,
    box,
    bodyRef: gridRef,
    count: lines,
    size: linePx,
    active: Math.floor(list.activeCard / columns),
    paddingStart: Math.round(HEADING_REM * rem),
    paddingEnd: room,
  });
  useEffect(() => {
    const target = scrollers.current;
    // Con su propio desplazamiento basta con subir hasta ellas: el foco lleva a la línea.
    target.cards = (index) => virtualizer.scrollToIndex(scrolls ? 0 : Math.floor(index / columns));
    return () => {
      target.cards = undefined;
    };
  }, [scrollers, virtualizer, columns, scrolls]);

  useEffect(() => list.settleFocus());

  const visible = virtualizer.getVirtualItems().map((item) => item.index);
  const lastVisible = visible.at(-1) ?? -1;
  useEffect(() => {
    if (expanded && lastVisible >= lines - 1 - PREFETCH_LINES) loadMore?.();
  }, [expanded, lastVisible, lines, loadMore]);

  // Plegadas son pocas: se pintan todas.
  const shownLines = expanded ? visible : Array.from({ length: lines }, (_, line) => line);

  return (
    <div className={scrolls ? TWO_LINES : ""}>
      <div
        ref={gridRef}
        role="grid"
        aria-label={label}
        aria-rowcount={total}
        aria-colcount={onRowMenu ? 2 : 1}
        aria-multiselectable="true"
        onKeyDown={list.onKeyDown}
        className="relative"
        style={{ height: lines * linePx - Math.round(GAP_REM * rem) }}
      >
        {shownLines.flatMap((line) =>
          folders.slice(line * columns, (line + 1) * columns).map((entry, column) => {
            const index = line * columns + column;
            const selected = selection.has(entry.path);
            const highlighted = !selected && entry.path === highlightPath;
            return (
              <div
                key={entry.path}
                {...list.rowProps(index, entry)}
                aria-rowindex={index + 1}
                data-highlighted={highlighted || undefined}
                className={`absolute top-0 flex select-none items-center rounded-lg border outline-offset-[-2px] transition-colors duration-150 ${
                  selected || highlighted
                    ? "border-accent bg-selection"
                    : "border-line bg-surface hover:bg-[color-mix(in_srgb,var(--color-fg)_4%,var(--color-surface))]"
                } ${entry.disabled ? "cursor-not-allowed opacity-50" : "cursor-default"}`}
                style={{
                  height: `${CARD_REM}rem`,
                  width: `calc((100% - ${(columns - 1) * GAP_REM}rem) / ${columns})`,
                  left: `calc((100% + ${GAP_REM}rem) * ${column / columns})`,
                  transform: `translateY(${line * linePx}px)`,
                }}
              >
                <div
                  role="gridcell"
                  className={`flex min-w-0 flex-1 items-center ${compact ? "gap-2 pl-2.5" : "gap-3 px-4"}`}
                >
                  <EntryIcon entry={entry} selected={selected} />
                  <div className="min-w-0">
                    {/* En móvil, dos líneas: en una se cortaban nombres cortos (ADR 0027 §130). */}
                    {compact ? (
                      <p
                        className="line-clamp-2 text-sm leading-tight font-medium wrap-anywhere"
                        title={entry.name}
                      >
                        {entry.name}
                      </p>
                    ) : (
                      <EntryName entry={entry} className="text-sm font-medium" />
                    )}
                    <p className="truncate text-xs text-muted">
                      {entry.disabled ? "Enlace no disponible" : dayText(entry)}
                    </p>
                  </div>
                </div>
                {onRowMenu && (
                  <div role="gridcell" className="flex shrink-0">
                    <RowMenuButton
                      entry={entry}
                      tabIndex={index === list.activeCard ? 0 : -1}
                      onOpen={(button) => {
                        list.setFocusIndex(index);
                        onRowMenu(entry, button);
                      }}
                    />
                  </div>
                )}
              </div>
            );
          }),
        )}
      </div>
    </div>
  );
}
