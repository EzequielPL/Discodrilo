import { ChevronDown, ChevronUp, MoveHorizontal } from "lucide-react";
import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRemPx } from "@/lib/rootScale";
import { Fallback, ViewerLoading } from "./Fallback";
import {
  anchorAt,
  currentPage,
  pageLayout,
  scrollTopFor,
  topForAnchor,
  visibleRange,
  type PdfLayout,
  type Size,
} from "./pdfLayout";
import { isCancellation, pdfErrorMessage } from "./pdfErrors";
import type { PdfDocument } from "./pdfjs";
import { MAX_ZOOM, MIN_ZOOM, clampScale, fitWidth } from "./pdfScale";
import { useZoomGestures } from "./useZoomGestures";
import { TOOLBAR_CLASS, ToolButton, ZoomControls, nextStep, previousStep } from "./ZoomControls";
import { scrollForZoom } from "./zoomGestures";

interface PdfViewProps {
  url: string;
  onDownload: () => void;
}

/** Puntos que suman o restan los botones de zoom (110 %, 120 %…), como el navegador. */
const ZOOM_STEP_PERCENT = 10;

/**
 * Tras el último evento de un gesto de zoom, espera antes de volver a pintar las
 * páginas a la escala nueva; mientras tanto se estiran las ya pintadas.
 */
const GESTURE_SETTLE_MS = 150;

/** Estado del contenedor al pedir un zoom en un punto, para conservarlo al maquetar. */
interface PendingZoom {
  x: number;
  y: number;
  left: number;
  width: number;
  /** Escala de pintado de la disposición que había en pantalla. */
  from: number;
}

const clampZoom = (zoom: number) =>
  Number.isFinite(zoom) ? Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom)) : 1;

/** Tamaños de página que se piden de una vez antes de volver a maquetar. */
const SIZE_BATCH = 25;

/** Hueco entre páginas (rem): el `gap-3` del contenido. */
const GAP_REM = 0.75;

interface Loaded {
  doc: PdfDocument;
  /** Tamaño de la página 1: estimación de las demás hasta conocer el suyo. */
  estimate: Size;
}

/**
 * PDF con pdf.js cargado bajo demanda (ADR 0027 §5) en páginas continuas, una
 * debajo de otra, como el visor del navegador (precisión 63, que sustituye la
 * página única de §33–35). Cada página reserva su alto desde el principio (el
 * de la página 1 hasta conocer el suyo) y solo se pintan en `<canvas>` las
 * visibles y una más por cada lado; las demás no tienen canvas y la que sale se
 * cancela y se libera. El campo «Página n de N» sigue al desplazamiento y salta
 * al escribir; ↑ ↓, Av/Re Pág, Inicio y Fin desplazan el contenedor (nativo).
 * «Ajustar al ancho» no pasa de 900 px a escala 1 (56,25rem; §32 y §50) y es el
 * 100 % del zoom (§66): los botones suman o restan 10 puntos, el porcentaje se
 * puede escribir y Ctrl + rueda, el pellizco y el doble clic amplían solo el
 * documento (§65). Quien lo usa le pone `key` por archivo; al desmontarse se
 * cancela todo.
 */
export function PdfView({ url, onDownload }: PdfViewProps) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<unknown>(null);
  // Tamaños reales distintos de la estimación (los iguales no hace falta guardarlos).
  const [known, setKnown] = useState<ReadonlyMap<number, Size>>(() => new Map());
  // Zoom relativo a «ajustar al ancho» (1 = 100 %).
  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(0);
  const [page, setPage] = useState(1);
  // Páginas visibles, calculadas para una disposición concreta.
  const [range, setRange] = useState<{ first: number; last: number; layout: PdfLayout | null }>({
    first: 1,
    last: 1,
    layout: null,
  });
  // Solo se anuncian los saltos pedidos (campo y flechas), no cada página al desplazarse.
  const [announced, setAnnounced] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const layoutRef = useRef<PdfLayout | null>(null);
  // `scrollTop` puesto por un salto: mientras no se mueva, la página es la pedida
  // (al final del documento no se puede subir más y otra ocuparía más).
  const pinnedRef = useRef<number | null>(null);
  const frameRef = useRef(0);
  const requested = useRef(new Set<number>());
  // Zoom en un punto (gesto, doble clic) pendiente de aplicar al maquetar.
  const pendingRef = useRef<PendingZoom | null>(null);
  // Último zoom pedido: los eventos de un gesto se encadenan entre renders.
  const targetRef = useRef(1);
  // Escala a la que se pintan los canvas mientras dura un gesto (después, `null`).
  const [frozen, setFrozen] = useState<number | null>(null);
  const settleRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Escala de la disposición en pantalla y escala de sus canvas.
  const shownScaleRef = useRef(0);
  const renderScaleRef = useRef(1);
  const rem = useRemPx();
  const fail = useCallback((reason: unknown) => setError(reason ?? new Error()), []);

  // Carga del documento (y de pdf.js, en su propio chunk) y tamaño de la página 1.
  useEffect(() => {
    let cancelled = false;
    let destroy: (() => void) | null = null;
    import("./pdfjs")
      .then(({ loadPdf }) => {
        if (cancelled) return;
        const load = loadPdf(url);
        destroy = load.destroy;
        return load.promise.then(async (doc) => {
          const estimate = await doc.pageSize(1);
          if (!cancelled) setLoaded({ doc, estimate });
        });
      })
      .catch((reason: unknown) => {
        if (!cancelled && !isCancellation(reason)) setError(reason ?? new Error());
      });
    return () => {
      cancelled = true;
      destroy?.();
    };
  }, [url]);

  const doc = loaded?.doc ?? null;
  const estimate = loaded?.estimate ?? null;
  const pages = doc?.numPages ?? 0;

  // Guarda los tamaños que llegan; solo actualiza si alguno difiere de la estimación.
  const remember = useCallback(
    (entries: [number, Size][]) => {
      if (!estimate) return;
      const different = entries.filter(
        ([, size]) => size.width !== estimate.width || size.height !== estimate.height,
      );
      if (different.length === 0) return;
      setKnown((previous) => {
        const next = new Map(previous);
        for (const [number, size] of different) next.set(number, size);
        return next;
      });
    },
    [estimate],
  );

  // Tamaño real de todas las páginas, por tandas y en segundo plano (como el
  // visor de pdf.js): el alto reservado y la barra de desplazamiento se corrigen
  // sin perder el punto de lectura.
  useEffect(() => {
    if (!doc) return;
    let cancelled = false;
    const sizes = requested.current;
    void (async () => {
      let batch: [number, Size][] = [];
      for (let number = 2; number <= doc.numPages && !cancelled; number++) {
        if (sizes.has(number)) continue;
        sizes.add(number);
        try {
          batch.push([number, await doc.pageSize(number)]);
        } catch {
          // El render de esa página mostrará el error.
          return;
        }
        if (batch.length >= SIZE_BATCH && !cancelled) {
          remember(batch);
          batch = [];
        }
      }
      if (!cancelled) remember(batch);
    })();
    return () => {
      cancelled = true;
      sizes.clear();
    };
  }, [doc, remember]);

  const fitScale = estimate ? clampScale(fitWidth(width, rem) / estimate.width) : 1;
  const scale = fitScale * zoom;
  const layout = useMemo(() => {
    if (!estimate) return null;
    const sizes = Array.from({ length: pages }, (_, index) => known.get(index + 1) ?? estimate);
    return pageLayout(sizes, scale, rem, GAP_REM * rem);
  }, [estimate, pages, known, scale, rem]);

  /** Recalcula las páginas visibles y la actual con la posición del contenedor. */
  const update = useCallback(() => {
    const element = scrollRef.current;
    const current = layoutRef.current;
    if (!element || !current) return;
    const top = element.scrollTop;
    const height = element.clientHeight;
    const next = visibleRange(current, top, height);
    setRange((previous) =>
      previous.first === next.first && previous.last === next.last && previous.layout === current
        ? previous
        : { ...next, layout: current },
    );
    if (pinnedRef.current !== null && Math.abs(top - pinnedRef.current) <= 1) return;
    pinnedRef.current = null;
    setPage(currentPage(current, top, height));
  }, []);

  // Un cálculo por fotograma como mucho al desplazarse.
  const schedule = useCallback(() => {
    if (typeof requestAnimationFrame !== "function") {
      update();
      return;
    }
    if (frameRef.current) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = 0;
      update();
    });
  }, [update]);

  useEffect(
    () => () => {
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
    },
    [],
  );

  // Ancho disponible para «ajustar al ancho»; un cambio de alto cambia las visibles.
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    setWidth(element.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      setWidth(element.clientWidth);
      schedule();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [doc, schedule]);

  // Al cambiar el zoom, el ancho o algún tamaño, el punto de lectura no se mueve.
  useLayoutEffect(() => {
    const element = scrollRef.current;
    const previous = layoutRef.current;
    layoutRef.current = layout;
    const pending = pendingRef.current;
    pendingRef.current = null;
    if (element && previous && layout && previous !== layout) {
      const top = nextTop(previous, layout, element.scrollTop, pending);
      if (Math.abs(top - element.scrollTop) >= 1) {
        element.scrollTop = top;
        if (pinnedRef.current !== null) pinnedRef.current = element.scrollTop;
      }
      if (pending && pending.from > 0) {
        element.scrollLeft = scrollForZoom(
          pending.left,
          pending.width,
          element.scrollWidth,
          pending.x,
          scale / pending.from,
        );
      }
    }
    shownScaleRef.current = scale;
    renderScaleRef.current = frozen ?? scale;
    update();
  }, [layout, scale, frozen, update]);

  useEffect(() => {
    targetRef.current = zoom;
  }, [zoom]);

  // Con una disposición nueva (zoom, ancho, tamaños), las visibles se calculan ya
  // en el punto de lectura que conservará el efecto de arriba: si se esperara a
  // él, se empezarían a pintar las páginas de la disposición anterior.
  let visible: { first: number; last: number } | null = range;
  if (layout && range.layout !== layout) {
    const element = scrollRef.current;
    const previous = layoutRef.current;
    if (!element) visible = null;
    else {
      const top =
        previous && previous !== layout
          ? nextTop(previous, layout, element.scrollTop, pendingRef.current)
          : element.scrollTop;
      visible = visibleRange(layout, top, element.clientHeight);
    }
  }
  const activeFirst = visible ? Math.max(1, visible.first - 1) : 1;
  const activeLast = visible ? Math.min(pages, visible.last + 1) : 0;

  // Las páginas que se van a pintar no esperan a la tanda de tamaños.
  useEffect(() => {
    if (!doc) return;
    const wanted: number[] = [];
    for (let number = activeFirst; number <= activeLast; number++) {
      if (number > 1 && !requested.current.has(number)) wanted.push(number);
    }
    if (wanted.length === 0) return;
    for (const number of wanted) requested.current.add(number);
    Promise.all(wanted.map(async (number) => [number, await doc.pageSize(number)] as [number, Size]))
      .then(remember)
      .catch(() => {});
  }, [doc, activeFirst, activeLast, remember]);

  const goTo = useCallback(
    (target: number) => {
      const element = scrollRef.current;
      const current = layoutRef.current;
      if (!element || !current) return;
      element.scrollTop = scrollTopFor(current, target);
      pinnedRef.current = element.scrollTop;
      setPage(target);
      setAnnounced(target);
      update();
    },
    [update],
  );

  /**
   * Cambia el zoom (relativo a ajustar) dejando fijo el punto `(x, y)` del
   * contenedor; sin punto, el borde superior (como al cambiar el ancho). En un
   * gesto, los canvas no se vuelven a pintar hasta que se detiene: mientras,
   * solo cambia el hueco de cada página y lo pintado se estira.
   */
  const zoomTo = useCallback(
    (target: number, point?: { x: number; y: number }, gesture = false) => {
      const element = scrollRef.current;
      const shown = layoutRef.current;
      const next = clampZoom(target);
      const changed = Math.abs(next - targetRef.current) > 1e-9;
      targetRef.current = next;
      if (element && shown && point && changed) {
        // La escala en pantalla es la de la disposición pintada, no la última pedida.
        pendingRef.current = {
          x: point.x,
          y: point.y,
          left: element.scrollLeft,
          width: element.scrollWidth,
          from: shownScaleRef.current,
        };
      }
      if (gesture) {
        setFrozen((current) => current ?? renderScaleRef.current);
        clearTimeout(settleRef.current);
        settleRef.current = setTimeout(() => setFrozen(null), GESTURE_SETTLE_MS);
      }
      setZoom(next);
    },
    [],
  );

  useEffect(() => () => clearTimeout(settleRef.current), []);

  useZoomGestures(
    scrollRef,
    (factor, x, y) => {
      if (layoutRef.current) zoomTo(targetRef.current * factor, { x, y }, true);
    },
    doc !== null,
  );

  if (error) {
    return (
      <Fallback title="No se puede previsualizar el PDF" tone="error" onDownload={onDownload}>
        {pdfErrorMessage(error)}
      </Fallback>
    );
  }
  if (!doc || !layout) return <ViewerLoading label="Cargando PDF…" />;

  const renderScale = frozen ?? scale;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Una sola fila desde 390 px (móvil); en pantallas aún más estrechas se
          parte antes que desbordar. Las flechas de página son ↑ ↓ para no
          confundirlas con las de archivo (← →) de la cabecera. */}
      <div role="toolbar" aria-label="Controles del PDF" className={TOOLBAR_CLASS}>
        {pages > 1 && (
          <>
            <ToolButton label="Página anterior" disabled={page <= 1} onClick={() => goTo(page - 1)}>
              <ChevronUp aria-hidden="true" className="size-4" />
            </ToolButton>
            <PageField page={page} pages={pages} onChange={goTo} />
            <ToolButton
              label="Página siguiente"
              disabled={page >= pages}
              onClick={() => goTo(page + 1)}
            >
              <ChevronDown aria-hidden="true" className="size-4" />
            </ToolButton>
            <span aria-live="polite" className="sr-only">
              {announced !== null && `Página ${announced} de ${pages}`}
            </span>
            <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-line sm:mx-2" />
          </>
        )}
        <ZoomControls
          percent={zoom * 100}
          min={MIN_ZOOM * 100}
          max={MAX_ZOOM * 100}
          onChange={(percent) => zoomTo(percent / 100)}
          stepUp={(percent) => nextStep(percent, ZOOM_STEP_PERCENT)}
          stepDown={(percent) => previousStep(percent, ZOOM_STEP_PERCENT)}
          fitLabel="Ajustar al ancho"
          fitIcon={<MoveHorizontal aria-hidden="true" className="size-4" />}
          fitted={Math.abs(zoom - 1) < 1e-9}
          onFit={() => zoomTo(1)}
        />
      </div>
      {/* Único desplazable del visor (el diálogo no se desplaza). Enfocable para
          moverlo con el teclado: ↑ ↓, Av/Re Pág, Inicio y Fin son del navegador;
          ← → desplazan si la página ampliada no cabe y, al llegar al borde,
          cambian de archivo (§18). */}
      <div
        ref={scrollRef}
        tabIndex={0}
        role="region"
        aria-label="Páginas del PDF"
        onScroll={schedule}
        // Doble clic o doble toque: de cualquier zoom al 100 % y del 100 % al 200 %.
        onDoubleClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
          zoomTo(Math.abs(zoom - 1) < 1e-9 ? 2 : 1, point);
        }}
        className="min-h-0 flex-1 touch-pan-x touch-pan-y overflow-auto overscroll-contain bg-bg -outline-offset-2"
      >
        {/* `w-max min-w-full`: centradas si caben; si no (zoom), desplazamiento horizontal. */}
        <div className="flex w-max min-w-full flex-col items-center gap-3 p-4">
          {layout.heights.map((height, index) => (
            <PdfPage
              key={index}
              doc={doc}
              number={index + 1}
              pages={pages}
              width={layout.widths[index]!}
              height={height}
              scale={renderScale}
              // Hasta medir el ancho no se pinta nada (la escala aún no es la buena).
              active={width > 0 && index + 1 >= activeFirst && index + 1 <= activeLast}
              onError={fail}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * Hueco de una página con su tamaño reservado. Activa (visible o vecina), tiene
 * canvas y se pinta; al dejar de estarlo se cancela el render, el canvas se
 * vacía (ancho y alto 0, para que el navegador suelte su memoria) y desaparece.
 */
const PdfPage = memo(function PdfPage({
  doc,
  number,
  pages,
  width,
  height,
  scale,
  active,
  onError,
}: {
  doc: PdfDocument;
  number: number;
  pages: number;
  width: number;
  height: number;
  scale: number;
  active: boolean;
  onError: (reason: unknown) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [painted, setPainted] = useState(false);

  // Render; un cambio de zoom cancela el anterior.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!active || !canvas) return;
    const task = doc.renderPage(number, canvas, { scale });
    let live = true;
    task.promise
      .then(() => {
        if (live) setPainted(true);
      })
      .catch((reason: unknown) => {
        if (live && !isCancellation(reason)) onError(reason);
      });
    return () => {
      live = false;
      task.cancel();
    };
  }, [doc, number, scale, active, onError]);

  // Liberación al salir del entorno visible.
  useEffect(() => {
    if (!active) return;
    const canvas = canvasRef.current;
    return () => {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      setPainted(false);
      doc.releasePage(number);
    };
  }, [doc, number, active]);

  return (
    <div
      role="img"
      aria-label={`Página ${number} de ${pages}`}
      aria-busy={(active && !painted) || undefined}
      data-page={number}
      style={{ width, height }}
      className={`relative shrink-0 ${painted ? "bg-white shadow" : "bg-surface ring-1 ring-line"}`}
    >
      {!painted && (
        <span className="absolute inset-0 flex items-center justify-center p-2 text-center text-sm text-muted">
          {active ? `Cargando página ${number}…` : `Página ${number}`}
        </span>
      )}
      {/* Ocupa el hueco: durante un gesto de zoom se estira hasta que se vuelve a pintar. */}
      {active && <canvas ref={canvasRef} className="absolute inset-0 block size-full" />}
    </div>
  );
});

/**
 * «Página [n] de N»: muestra la página actual (sigue al desplazamiento); se
 * escribe un número y se salta con Intro o al salir del campo. Un valor fuera
 * de 1..N (o que no es un número) vuelve en silencio a la página actual. ← →
 * dentro del campo mueven el cursor: el visor no cambia de archivo con el foco
 * en un `input` (Escape sigue cerrando el visor).
 */
export function PageField({
  page,
  pages,
  onChange,
}: {
  page: number;
  pages: number;
  onChange: (page: number) => void;
}) {
  const id = useId();
  // Lo escrito y aún no confirmado; `null` muestra la página actual.
  const [draft, setDraft] = useState<string | null>(null);

  function commit() {
    if (draft === null) return;
    const text = draft.trim();
    const value = /^\d+$/.test(text) ? Number(text) : Number.NaN;
    // También la actual: vuelve a su principio, como en el visor del navegador.
    if (value >= 1 && value <= pages) onChange(value);
    setDraft(null);
  }

  return (
    <div className="flex items-center gap-1 sm:gap-1.5">
      <label htmlFor={id} className="sr-only sm:not-sr-only">
        Página
      </label>
      <input
        id={id}
        type="text"
        inputMode="numeric"
        enterKeyHint="go"
        autoComplete="off"
        aria-describedby={`${id}-total`}
        value={draft ?? String(page)}
        onChange={(event) => setDraft(event.target.value)}
        onFocus={(event) => event.target.select()}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          commit();
          event.currentTarget.select();
        }}
        className="h-11 w-11 rounded-sm border border-control bg-surface px-1 text-center text-base text-fg tabular-nums sm:h-8 sm:w-12 sm:text-sm"
      />
      <span id={`${id}-total`} className="tabular-nums whitespace-nowrap">
        de {pages}
      </span>
    </div>
  );
}

/**
 * `scrollTop` en la disposición `layout` que conserva el punto de lectura de
 * `previous`: el del borde superior o, con un zoom en un punto, el de la altura
 * del gesto, que queda a la misma altura.
 */
function nextTop(previous: PdfLayout, layout: PdfLayout, top: number, pending: PendingZoom | null): number {
  const y = pending?.y ?? 0;
  return topForAnchor(layout, anchorAt(previous, top + y)) - y;
}
