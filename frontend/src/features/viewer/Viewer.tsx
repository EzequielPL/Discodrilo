import { ChevronLeft, ChevronRight, Download, FileX, X } from "lucide-react";
import {
  forwardRef,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { Alert } from "@/components/ui/Alert";
import { previewUrl } from "@/lib/api";
import { useDocumentTitle } from "@/lib/useDocumentTitle";
import { useStrayClicks } from "@/lib/useStrayClicks";
import type { Entry } from "@/types/api";
import { Fallback, ViewerLoading } from "./Fallback";
import { ImageView } from "./ImageView";
import { PdfView } from "./PdfView";
import { canScrollHorizontally } from "./scroll";
import { TextView } from "./TextView";
import { previewKind } from "./types";
import type { ViewerStatus } from "./useFolderViewer";

interface ViewerProps {
  shareId: string;
  /** Nombre pedido en la URL (se muestra aunque el archivo no exista). */
  name: string;
  entry: Entry | null;
  status: ViewerStatus;
  position: { index: number; count: number; more: boolean } | null;
  /** Ausentes cuando no hay archivo anterior/siguiente. */
  onPrevious?: () => void;
  onNext?: () => void;
  navigating: boolean;
  onClose: () => void;
  onDownload: (entry: Entry) => void;
  /** Por qué no se pudo descargar este archivo; los avisos emergentes quedan detrás. */
  downloadError?: string | null;
}

/**
 * Visor a pantalla completa (RF-9, ADR 0027 §2 y 4–7): diálogo modal sobre
 * `<dialog>` nativo (foco atrapado y fondo inerte). El foco entra en «Cerrar» y
 * vuelve a quien lo abrió. ← → cambian de archivo (salvo en contenido que aún
 * se puede desplazar en horizontal); Escape cierra. La descarga
 * está siempre visible en la cabecera.
 */
export function Viewer({
  shareId,
  name,
  entry,
  status,
  position,
  onPrevious,
  onNext,
  navigating,
  onClose,
  onDownload,
  downloadError,
}: ViewerProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const closing = useRef(false);
  // Por encima del título de la carpeta mientras el visor está abierto.
  useDocumentTitle(name, 1);
  const [opener] = useState(() =>
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );

  useLayoutEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    closeRef.current?.focus();
    // El contenido del visor se desplaza por dentro: la página de fondo, no.
    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = overflow;
      if (dialog?.open) dialog.close();
      if (opener?.isConnected) opener.focus();
    };
  }, [opener]);

  // Nuevo archivo: se puede volver a cerrar (la URL cambió sin desmontar).
  useEffect(() => {
    closing.current = false;
  }, [name]);

  function close() {
    // Escape llega por keydown y por `cancel`: cerrar dos veces retrocedería dos entradas.
    if (closing.current) return;
    closing.current = true;
    onClose();
  }

  function onKeyDown(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }
    const target = event.target as HTMLElement;
    if (target.closest("input, textarea, select, [contenteditable='true']")) return;
    // En contenido desplazable (texto sin ajuste, PDF ampliado) ← → desplazan
    // mientras quede recorrido en esa dirección; al llegar al borde, cambian de archivo.
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      if (canScrollHorizontally(target, event.key === "ArrowLeft" ? -1 : 1)) return;
    }
    if (event.key === "ArrowLeft" && onPrevious) {
      event.preventDefault();
      onPrevious();
    } else if (event.key === "ArrowRight" && onNext) {
      event.preventDefault();
      onNext();
    }
  }

  // El segundo clic de un doble clic en la lista cae aquí: no pulsa ni amplía nada.
  const clicks = useStrayClicks();
  function ignore(event: MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
  }

  const download = entry ? () => onDownload(entry) : undefined;

  return (
    <dialog
      ref={ref}
      aria-modal="true"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onKeyDown={onKeyDown}
      onClickCapture={(event) => {
        if (clicks.click(event.detail, "visor")) ignore(event);
      }}
      onDoubleClickCapture={(event) => {
        if (clicks.doubleClick()) ignore(event);
      }}
      className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none flex-col overflow-hidden bg-bg p-0 text-fg backdrop:bg-black/60 open:flex"
    >
      <header className="flex shrink-0 items-center gap-1 border-b border-line bg-surface px-2 py-2 sm:gap-2 sm:px-4">
        <div className="min-w-0 flex-1">
          {/* Hasta dos líneas en móvil (una desde `sm`); `title` muestra el nombre entero. */}
          <h2
            id={titleId}
            className="line-clamp-2 text-base leading-tight font-semibold wrap-anywhere sm:line-clamp-1 sm:leading-normal"
            title={name}
          >
            {name}
          </h2>
          <p aria-live="polite" className="h-4 text-xs text-muted tabular-nums">
            {position && (
              <>
                <span className="sr-only">Archivo </span>
                {position.index} de {position.count}
                {position.more && (
                  <>
                    <span aria-hidden="true">+</span>
                    <span className="sr-only"> o más</span>
                  </>
                )}
              </>
            )}
            {navigating && " · Cargando…"}
          </p>
        </div>
        <HeaderButton label="Archivo anterior" onClick={onPrevious}>
          <ChevronLeft aria-hidden="true" className="size-5" />
        </HeaderButton>
        <HeaderButton label="Archivo siguiente" onClick={onNext}>
          <ChevronRight aria-hidden="true" className="size-5" />
        </HeaderButton>
        {/* Sin archivo no hay nada que descargar: el botón desaparece en «No
            encontrado» (deshabilitado parecía activo); mientras se busca se
            reserva su sitio deshabilitado para que la cabecera no salte. */}
        {status !== "missing" && (
          <button
            type="button"
            onClick={download}
            disabled={!download}
            aria-label="Descargar"
            title="Descargar"
            className="inline-flex size-11 items-center justify-center gap-2 rounded-sm border border-transparent bg-accent text-sm font-medium text-on-accent hover:bg-accent-strong disabled:opacity-40 sm:size-auto sm:min-h-10 sm:px-4"
          >
            <Download aria-hidden="true" className="size-4" />
            <span aria-hidden="true" className="hidden sm:inline">
              Descargar
            </span>
          </button>
        )}
        <HeaderButton ref={closeRef} label="Cerrar visor" onClick={close}>
          <X aria-hidden="true" className="size-5" />
        </HeaderButton>
      </header>
      <div className="flex min-h-0 flex-1 flex-col">
        {/* Si ya no está, lo dice el contenido en cuanto llega el listado. */}
        {downloadError && status !== "missing" && (
          <Alert tone="error" className="m-2 mb-0">
            {downloadError}
          </Alert>
        )}
        <ViewerContent shareId={shareId} entry={entry} status={status} onDownload={download} />
      </div>
    </dialog>
  );
}

function ViewerContent({
  shareId,
  entry,
  status,
  onDownload,
}: {
  shareId: string;
  entry: Entry | null;
  status: ViewerStatus;
  onDownload?: () => void;
}) {
  if (status === "locating") return <ViewerLoading label="Buscando el archivo…" />;
  if (!entry || !onDownload) {
    return (
      <Fallback title="Este archivo no existe" tone="missing" icon={FileX}>
        Puede que se haya movido, renombrado o eliminado.
      </Fallback>
    );
  }
  const url = previewUrl(shareId, entry.path);
  switch (previewKind(entry.name)) {
    case "image":
      return <ImageView key={entry.path} url={url} name={entry.name} onDownload={onDownload} />;
    case "text":
      return <TextView key={entry.path} shareId={shareId} path={entry.path} onDownload={onDownload} />;
    case "pdf":
      return <PdfView key={entry.path} url={url} onDownload={onDownload} />;
    default:
      return (
        <Fallback title="No se puede previsualizar" onDownload={onDownload}>
          Este tipo de archivo no tiene vista previa.
        </Fallback>
      );
  }
}

const HeaderButton = forwardRef<
  HTMLButtonElement,
  { label: string; onClick?: () => void; children: ReactNode }
>(function HeaderButton({ label, onClick, children }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      title={label}
      // aria-disabled (no disabled): el botón conserva el foco al llegar al final.
      aria-disabled={!onClick || undefined}
      onClick={onClick}
      className="inline-flex size-11 shrink-0 items-center justify-center rounded-sm text-fg hover:bg-selection aria-disabled:opacity-40 sm:size-10"
    >
      {children}
    </button>
  );
});
