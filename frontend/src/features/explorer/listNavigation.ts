/**
 * Lo que se ve de un listado, en posiciones de `entries`: las carpetas `[0, cards)`,
 * en líneas de `columns` tarjetas (una columna, si van en lista), y las filas de la
 * tabla de archivos `[first, end)`. Entre `cards` y `first` quedan las carpetas
 * plegadas. Sin carpetas, `cards` y `first` valen 0.
 */
export interface ListLayout {
  cards: number;
  columns: number;
  first: number;
  end: number;
}

/** Cuántas líneas de carpetas y cuántas filas de archivos avanzan Re Pág y Av Pág. */
export interface PageSize {
  lines: number;
  rows: number;
}

/** Si la posición se ve (no es una carpeta plegada). */
export function isShown(index: number, { cards, first, end }: ListLayout): boolean {
  return (index >= 0 && index < cards) || (index >= first && index < end);
}

/**
 * Posición a la que lleva una tecla, o `null` si ahí no mueve el foco. Izquierda y
 * derecha solo cuentan entre tarjetas; arriba y abajo pasan de las carpetas a los
 * archivos y vuelta.
 */
export function moveTarget(
  key: string,
  index: number,
  layout: ListLayout,
  page: PageSize,
): number | null {
  const { cards, columns, first, end } = layout;
  const inCards = index < cards;
  const hasRows = first < end;
  /** Primera tarjeta de la última línea. */
  const lastLine = cards > 0 ? cards - 1 - ((cards - 1) % columns) : 0;

  function down(lines: number, rows: number): number {
    if (!inCards) return Math.min(index + rows, end - 1);
    const target = index + lines * columns;
    if (target < cards) return target;
    // La última línea puede estar a medias: antes de salir se pasa por ella.
    if (index < lastLine) return cards - 1;
    return hasRows ? first : index;
  }

  function up(lines: number, rows: number): number {
    if (inCards) {
      const target = index - lines * columns;
      return target >= 0 ? target : index % columns;
    }
    if (index > first) return Math.max(index - rows, first);
    return cards > 0 ? lastLine : index;
  }

  switch (key) {
    case "ArrowRight":
      return inCards && columns > 1 ? Math.min(index + 1, cards - 1) : null;
    case "ArrowLeft":
      return inCards && columns > 1 ? Math.max(index - 1, 0) : null;
    case "ArrowDown":
      return down(1, 1);
    case "ArrowUp":
      return up(1, 1);
    case "PageDown":
      return down(page.lines, page.rows);
    case "PageUp":
      return up(page.lines, page.rows);
    case "Home":
      return cards > 0 ? 0 : first;
    case "End":
      return hasRows ? end - 1 : cards - 1;
    default:
      return null;
  }
}
