import { ChevronDown, ChevronUp, X } from "lucide-react";
import { useId, useRef } from "react";
import { useMatch } from "react-router";
import { usePublishPanelSpace } from "./panelSpace";
import { panelVisible, summarize } from "./state";
import { IconButton, liveText, ProgressBar, UploadList } from "./UploadList";
import { useUploads } from "./UploadsProvider";

/**
 * Panel de subidas (§7): progreso, velocidad, tiempo restante, pausa, reintento,
 * error con motivo, conflicto pendiente, completado y minimizado. Vive en el
 * layout autenticado y lee el estado global, así que sobrevive a la navegación.
 * Flota sobre el contenido sin moverlo y se puede ocultar aunque haya subidas en
 * curso, que siguen (ADR 0027 §91). En «Transferencias» no se muestra: la página
 * ya lista lo mismo.
 */
export function UploadsPanel() {
  const uploads = useUploads();
  const { items, minimized } = uploads.state;
  const titleId = useId();
  const listId = useId();
  const panelRef = useRef<HTMLElement>(null);
  const onPage = useMatch("/transferencias") !== null;
  const shown = panelVisible(uploads.state) && !onPage;
  usePublishPanelSpace(panelRef, shown);

  if (!shown) return null;

  const summary = summarize(items);
  const overall =
    summary.bytesTotal === 0
      ? summary.completed === summary.total
        ? 100
        : 0
      : Math.floor((summary.bytesSent / summary.bytesTotal) * 100);

  function hide() {
    uploads.hidePanel();
    // El botón desaparece: el foco sigue en la página, sin desplazarla.
    document.getElementById("contenido")?.focus({ preventScroll: true });
  }

  return (
    <section
      ref={panelRef}
      aria-labelledby={titleId}
      data-upload-panel=""
      className="fixed inset-x-0 bottom-0 z-30 flex max-h-[60dvh] flex-col rounded-t-lg border border-line bg-surface text-fg shadow-lg sm:inset-x-auto sm:bottom-4 sm:right-4 sm:max-h-[45dvh] sm:w-[26rem] sm:max-w-[calc(100vw-2rem)] sm:rounded-lg"
    >
      <p aria-live="polite" className="sr-only">
        {liveText(items)}
      </p>
      <header className="flex min-h-14 items-center gap-2 border-b border-line px-3">
        <div className="min-w-0 flex-1">
          <h2 id={titleId} className="text-sm font-semibold">
            Subidas
          </h2>
          <p className="truncate text-xs text-muted">
            {`${summary.completed} de ${summary.total} completadas`}
            {summary.failed > 0 && ` · ${summary.failed} con error`}
            {summary.conflicts > 0 && ` · ${summary.conflicts} con conflicto`}
            {summary.active > 0 && ` · ${overall} %`}
          </p>
        </div>
        {summary.completed > 0 && !minimized && (
          <button
            type="button"
            onClick={uploads.clearCompleted}
            className="min-h-11 shrink-0 rounded-sm px-2 text-xs font-medium text-accent hover:bg-selection sm:min-h-9"
          >
            Limpiar completadas
          </button>
        )}
        <IconButton
          icon={minimized ? ChevronUp : ChevronDown}
          label={minimized ? "Expandir el panel de subidas" : "Minimizar el panel de subidas"}
          onClick={() => uploads.setMinimized(!minimized)}
          expanded={!minimized}
          controls={listId}
        />
        <IconButton icon={X} label="Ocultar el panel de subidas" onClick={hide} />
      </header>
      {minimized ? (
        <ProgressBar value={overall} label="Progreso total de las subidas" thin />
      ) : (
        <UploadList id={listId} items={items} className="min-h-0 overflow-y-auto" />
      )}
    </section>
  );
}
