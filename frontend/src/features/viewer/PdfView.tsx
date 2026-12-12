import { ChevronDown, ChevronUp, MoveHorizontal, ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useRemPx } from "@/lib/rootScale";
import { Fallback, ViewerLoading } from "./Fallback";
import { isCancellation, pdfErrorMessage } from "./pdfErrors";
import type { PdfDocument } from "./pdfjs";
import { MAX_SCALE, MIN_SCALE, clampScale, fitWidth } from "./pdfScale";

interface PdfViewProps {
  url: string;
  onDownload: () => void;
}

type Zoom = "fit" | number;

const ZOOM_STEP = 1.25;

/**
 * PDF con pdf.js cargado bajo demanda (ADR 0027 §5): una página cada vez en
 * `<canvas>`, con navegación de páginas (flechas arriba/abajo y campo «Página
 * n de N», ocultos si solo hay una) y zoom; «ajustar al ancho» no pasa de
 * 900 px a escala 1 (56,25rem; crece con la escala de escritorio, ADR 0027
 * §32–35 y §50). Quien lo usa le pone `key` por
 * archivo; al desmontarse se cancelan la carga y el render en curso.
 */
export function PdfView({ url, onDownload }: PdfViewProps) {
  const [doc, setDoc] = useState<PdfDocument | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState<Zoom>("fit");
  const [shownScale, setShownScale] = useState<number | null>(null);
  const [width, setWidth] = useState(0);
  const [rendering, setRendering] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rem = useRemPx();

  // Carga del documento (y de pdf.js, en su propio chunk).
  useEffect(() => {
    let cancelled = false;
    let destroy: (() => void) | null = null;
    import("./pdfjs")
      .then(({ loadPdf }) => {
        if (cancelled) return;
        const load = loadPdf(url);
        destroy = load.destroy;
        return load.promise.then((loaded) => {
          if (!cancelled) setDoc(loaded);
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

  // Ancho disponible para «ajustar al ancho».
  const hasDoc = doc !== null;
  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    setWidth(element.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasDoc]);

  // Render de la página actual; un cambio de página, zoom o tamaño cancela el anterior.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!doc || !canvas) return;
    const request = zoom === "fit" ? { fitWidth: fitWidth(width, rem) } : { scale: zoom };
    const task = doc.renderPage(page, canvas, request);
    let active = true;
    setRendering(true);
    task.promise
      .then((scale) => {
        if (active) setShownScale(scale);
      })
      .catch((reason: unknown) => {
        if (active && !isCancellation(reason)) setError(reason ?? new Error());
      })
      .finally(() => {
        if (active) setRendering(false);
      });
    return () => {
      active = false;
      task.cancel();
    };
  }, [doc, page, zoom, width, rem]);

  if (error) {
    return (
      <Fallback title="No se puede previsualizar el PDF" tone="error" onDownload={onDownload}>
        {pdfErrorMessage(error)}
      </Fallback>
    );
  }
  if (!doc) return <ViewerLoading label="Cargando PDF…" />;

  const pages = doc.numPages;
  const current = shownScale ?? 1;
  const zoomBy = (factor: number) => setZoom(clampScale(current * factor));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Una sola fila desde 390 px (móvil); en pantallas aún más estrechas se
          parte antes que desbordar. Las flechas de página son ↑ ↓ para no
          confundirlas con las de archivo (← →) de la cabecera. */}
      <div
        role="toolbar"
        aria-label="Controles del PDF"
        className="flex flex-wrap items-center justify-center gap-0.5 border-b border-line px-1 py-1 text-sm sm:gap-1 sm:px-2"
      >
        {pages > 1 && (
          <>
            <ToolButton
              label="Página anterior"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              <ChevronUp aria-hidden="true" className="size-4" />
            </ToolButton>
            <PageField page={page} pages={pages} onChange={setPage} />
            <ToolButton
              label="Página siguiente"
              disabled={page >= pages}
              onClick={() => setPage(page + 1)}
            >
              <ChevronDown aria-hidden="true" className="size-4" />
            </ToolButton>
            <span aria-live="polite" className="sr-only">
              Página {page} de {pages}
            </span>
            <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-line sm:mx-2" />
          </>
        )}
        <ToolButton
          label="Reducir"
          disabled={current <= MIN_SCALE}
          onClick={() => zoomBy(1 / ZOOM_STEP)}
        >
          <ZoomOut aria-hidden="true" className="size-4" />
        </ToolButton>
        <span className="min-w-10 text-center text-xs tabular-nums sm:min-w-14 sm:text-sm">
          {Math.round(current * 100)} %
        </span>
        <ToolButton
          label="Ampliar"
          disabled={current >= MAX_SCALE}
          onClick={() => zoomBy(ZOOM_STEP)}
        >
          <ZoomIn aria-hidden="true" className="size-4" />
        </ToolButton>
        <ToolButton
          label="Ajustar al ancho"
          pressed={zoom === "fit"}
          onClick={() => setZoom("fit")}
        >
          <MoveHorizontal aria-hidden="true" className="size-4" />
        </ToolButton>
      </div>
      {/* Enfocable para desplazarlo con el teclado cuando la página no cabe
          (con el foco aquí, ← → desplazan antes de cambiar de archivo). */}
      <div
        ref={scrollRef}
        tabIndex={0}
        role="region"
        aria-label="Página del PDF"
        aria-busy={rendering || undefined}
        className="min-h-0 flex-1 overflow-auto bg-bg p-4"
      >
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={`Página ${page} de ${pages}`}
          className="mx-auto block bg-white shadow"
        />
      </div>
    </div>
  );
}

/**
 * «Página [n] de N»: se escribe el número y se salta con Intro o al salir del
 * campo. Un valor fuera de 1..N (o que no es un número) vuelve en silencio a la
 * página actual. ← → dentro del campo mueven el cursor: el visor no cambia de
 * archivo con el foco en un `input` (Escape sigue cerrando el visor).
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
    if (value >= 1 && value <= pages && value !== page) onChange(value);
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

function ToolButton({
  label,
  disabled,
  pressed,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  pressed?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className="inline-flex size-11 shrink-0 items-center justify-center rounded-sm text-fg hover:bg-selection disabled:opacity-40 aria-pressed:bg-selection aria-pressed:text-accent sm:size-10"
    >
      {children}
    </button>
  );
}
