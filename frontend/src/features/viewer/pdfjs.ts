// Única puerta a pdf.js (ADR 0027 §5). Este módulo solo se carga con `import()`
// desde PdfView, así que pdf.js y su worker van en chunks aparte y únicamente se
// descargan al abrir un PDF. El worker es un archivo propio (sin CDN).
import {
  AnnotationMode,
  GlobalWorkerOptions,
  getDocument,
  type PDFDocumentProxy,
} from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { canvasSize, clampRenderScale } from "./pdfScale";

GlobalWorkerOptions.workerSrc = workerUrl;

type DocumentInitParameters = NonNullable<Parameters<typeof getDocument>[0]>;

/** Documento abierto: lo mínimo que usa el visor. */
export interface PdfDocument {
  numPages: number;
  /**
   * Pinta la página `number` (desde 1) en `canvas` a `scale` (CSS, acotada a
   * 0,0625–16: ajustar por zoom) × devicePixelRatio, con el canvas limitado a 2^24
   * píxeles. Solo cambia el canvas al terminar; su tamaño en pantalla, el del hueco.
   */
  renderPage(number: number, canvas: HTMLCanvasElement, scale: ScaleRequest): PdfRender;
  /** Tamaño de la página `number` a escala 1 (px CSS, ya rotada). */
  pageSize(number: number): Promise<PageSize>;
  /**
   * Libera lo que pdf.js guarda de una página ya pintada (lista de operaciones,
   * imágenes decodificadas) cuando su canvas deja de mostrarse. No hace nada si
   * aún se está pintando.
   */
  releasePage(number: number): void;
}

export interface PageSize {
  width: number;
  height: number;
}

/** Escala fija o «ajustar al ancho» del contenedor (en px CSS). */
export type ScaleRequest = { scale: number } | { fitWidth: number };

export interface PdfRender {
  /** Escala CSS finalmente aplicada (para mostrar el zoom). */
  promise: Promise<number>;
  cancel(): void;
}

export interface PdfLoad {
  promise: Promise<PdfDocument>;
  destroy(): void;
}

// pdf.js 6 ya no genera código con eval (no existe `isEvalSupported`) y
// `enableScripting` solo lo lee la capa de anotaciones HTML, que no se usa (el
// motor de scripts va en pdf.sandbox, que no se carga). Se pasan igualmente por
// si una versión futura las recupera; XFA (formularios) queda desactivado.
// Sin cmaps, fuentes estándar ni wasm (ADR 0027 §12): esos PDF pueden verse mal
// o fallar y se ofrece la descarga.
const SAFE_OPTIONS = {
  isEvalSupported: false,
  enableScripting: false,
  enableXfa: false,
} as Partial<DocumentInitParameters>;

export function loadPdf(url: string): PdfLoad {
  const task = getDocument({ ...SAFE_OPTIONS, url, withCredentials: false });
  return {
    promise: task.promise.then((doc) => wrap(doc)),
    destroy: () => void task.destroy(),
  };
}

function wrap(doc: PDFDocumentProxy): PdfDocument {
  return {
    numPages: doc.numPages,
    pageSize(number) {
      // pdf.js guarda cada página pedida: pintarla después no repite el trabajo.
      return doc.getPage(number).then((page) => {
        const { width, height } = page.getViewport({ scale: 1 });
        return { width, height };
      });
    },
    releasePage(number) {
      doc
        .getPage(number)
        .then((page) => page.cleanup())
        .catch(() => {});
    },
    renderPage(number, canvas, request) {
      let cancelled = false;
      let cancelTask: (() => void) | null = null;
      const promise = doc.getPage(number).then(async (page) => {
        if (cancelled) throw new DOMException("Cancelado", "AbortError");
        const base = page.getViewport({ scale: 1 });
        const scale = clampRenderScale(
          "scale" in request ? request.scale : request.fitWidth / base.width,
        );
        const viewport = page.getViewport({ scale });
        const size = canvasSize(viewport.width, viewport.height, window.devicePixelRatio || 1);
        // Se pinta en un canvas aparte y se copia al terminar: al cambiar el zoom
        // la página no se queda en blanco mientras tanto (ADR 0027 §65). El
        // tamaño en pantalla lo pone el hueco de la página (el canvas lo ocupa).
        const buffer = document.createElement("canvas");
        buffer.width = size.width;
        buffer.height = size.height;
        const { ratio } = size;
        try {
          const task = page.render({
            canvas: buffer,
            viewport,
            transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0],
            // Las anotaciones se pintan en el canvas con su apariencia (sellos,
            // campos rellenos…), pero sin capa HTML ni formularios interactivos.
            annotationMode: AnnotationMode.ENABLE,
          });
          cancelTask = () => task.cancel();
          await task.promise;
          if (cancelled) throw new DOMException("Cancelado", "AbortError");
          canvas.width = size.width;
          canvas.height = size.height;
          canvas.getContext("2d")?.drawImage(buffer, 0, 0);
        } finally {
          // El navegador suelta la memoria del canvas auxiliar.
          buffer.width = 0;
          buffer.height = 0;
        }
        return scale;
      });
      return {
        promise,
        cancel() {
          cancelled = true;
          cancelTask?.();
        },
      };
    },
  };
}
