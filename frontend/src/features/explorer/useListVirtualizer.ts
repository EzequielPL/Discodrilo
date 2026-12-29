import {
  defaultRangeExtractor,
  useVirtualizer,
  useWindowVirtualizer,
  type Range,
} from "@tanstack/react-virtual";
import { useCallback, useEffect, useLayoutEffect, useState, type RefObject } from "react";

interface ListVirtualizerOptions {
  compact: boolean;
  /** Lo que se desplaza en escritorio; en móvil, la página. */
  box: HTMLElement | null;
  bodyRef: RefObject<HTMLElement | null>;
  count: number;
  size: number;
  /** Línea que se pinta siempre, aunque quede fuera de la vista: la del tabulador. */
  active: number;
  /** Alto que tapa la cabecera fija: no se deja debajo lo que se lleva a la vista. */
  paddingStart: number;
  /** Alto que tapa un aviso al pie de la caja. */
  paddingEnd: number;
}

/** Virtualizador de una zona del listado: las líneas de tarjetas o las filas. */
export function useListVirtualizer({
  compact,
  box,
  bodyRef,
  count,
  size,
  active,
  paddingStart,
  paddingEnd,
}: ListVirtualizerOptions) {
  // Distancia de la zona al principio de lo que se desplaza. Se mide tras cada
  // render (sin dependencias a propósito): la mueven un aviso, una barra o las
  // carpetas al desplegarse, y siempre llegan con un render del padre. React
  // descarta el estado si la medida no cambia, así que no hay bucle.
  const [offset, setOffset] = useState(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const { top } = body.getBoundingClientRect();
    if (compact) {
      setOffset(Math.round(top + window.scrollY));
    } else if (box) {
      const origin = box.getBoundingClientRect().top + box.clientTop - box.scrollTop;
      setOffset(Math.round(top - origin));
    }
  });

  const rangeExtractor = useCallback(
    (range: Range) => {
      const indexes = defaultRangeExtractor(range);
      if (active >= 0 && active < range.count && !indexes.includes(active)) {
        indexes.push(active);
        indexes.sort((a, b) => a - b);
      }
      return indexes;
    },
    [active],
  );

  const shared = {
    count,
    estimateSize: () => size,
    overscan: 8,
    scrollMargin: offset,
    rangeExtractor,
  };
  const boxVirtualizer = useVirtualizer({
    ...shared,
    enabled: !compact,
    getScrollElement: () => box,
    scrollPaddingStart: paddingStart,
    scrollPaddingEnd: paddingEnd,
  });
  const windowVirtualizer = useWindowVirtualizer({ ...shared, enabled: compact });
  const virtualizer = compact ? windowVirtualizer : boxVirtualizer;
  // Al cambiar la escala (cruzar un breakpoint) lo ya medido se recalcula.
  useEffect(() => {
    virtualizer.measure();
  }, [virtualizer, size]);
  return virtualizer;
}
