import { ChevronLeft, ChevronRight, MoveHorizontal, ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Fallback, ViewerLoading } from "./Fallback";
import { isCancellation, pdfErrorMessage } from "./pdfErrors";
import type { PdfDocument } from "./pdfjs";
import { MAX_SCALE, MIN_SCALE, clampScale } from "./pdfScale";

interface PdfViewProps {
  url: string;
  onDownload: () => void;
}

type Zoom = "fit" | number;

const ZOOM_STEP = 1.25;
/** Margen horizontal al ajustar al ancho (px CSS). */
const FIT_PADDING = 32;

/**
 * PDF con pdf.js cargado bajo demanda (ADR 0027 §5): una página cada vez en
 * `<canvas>`, con navegación de páginas y zoom. Quien lo usa le pone `key` por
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
    const request =
      zoom === "fit" ? { fitWidth: Math.max(width - FIT_PADDING, 100) } : { scale: zoom };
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
  }, [doc, page, zoom, width]);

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
      <div
        role="toolbar"
        aria-label="Controles del PDF"
        className="flex flex-wrap items-center justify-center gap-1 border-b border-line px-2 py-1 text-sm"
      >
        <ToolButton label="Página anterior" disabled={page <= 1} onClick={() => setPage(page - 1)}>
          <ChevronLeft aria-hidden="true" className="size-4" />
        </ToolButton>
        <span aria-live="polite" className="min-w-28 text-center tabular-nums">
          Página {page} de {pages}
        </span>
        <ToolButton
          label="Página siguiente"
          disabled={page >= pages}
          onClick={() => setPage(page + 1)}
        >
          <ChevronRight aria-hidden="true" className="size-4" />
        </ToolButton>
        <span aria-hidden="true" className="mx-2 h-5 w-px bg-line" />
        <ToolButton label="Reducir" disabled={current <= MIN_SCALE} onClick={() => zoomBy(1 / ZOOM_STEP)}>
          <ZoomOut aria-hidden="true" className="size-4" />
        </ToolButton>
        <span className="min-w-14 text-center tabular-nums">{Math.round(current * 100)} %</span>
        <ToolButton label="Ampliar" disabled={current >= MAX_SCALE} onClick={() => zoomBy(ZOOM_STEP)}>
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
      className="inline-flex size-10 items-center justify-center rounded-sm text-fg hover:bg-selection disabled:opacity-40 aria-pressed:bg-selection aria-pressed:text-accent"
    >
      {children}
    </button>
  );
}
