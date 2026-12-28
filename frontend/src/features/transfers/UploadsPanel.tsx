import { ChevronDown, X } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { useMatch } from "react-router";
import { usePublishPanelSpace } from "./panelSpace";
import { isMoving, panelVisible, summarize } from "./state";
import { UploadCroc } from "./UploadCroc";
import { IconButton, liveText, ProgressBar, UploadList } from "./UploadList";
import { useUploads } from "./UploadsProvider";

/** Lo que se ve el ✓ del cocodrilo antes de irse. */
const DONE_MS = 4000;

/** El panel desaparece: el foco sigue en la página, sin desplazarla. */
function focusPage() {
  document.getElementById("contenido")?.focus({ preventScroll: true });
}

/**
 * Panel de subidas (§7): progreso, velocidad, tiempo restante, pausa, reintento,
 * error con motivo, conflicto pendiente, completado y oculto. Vive en el layout
 * autenticado y lee el estado global, así que sobrevive a la navegación. Flota
 * sobre el contenido sin moverlo (ADR 0027 §91). Con subidas en curso, que siguen,
 * se puede ocultar, y queda un cocodrilo animado con el progreso (§95), o cerrar,
 * y no queda nada. En «Transferencias» no se muestra: la página ya lista lo mismo.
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

  const summary = summarize(items);
  const done = summary.active === 0 && summary.failed === 0;
  const leaving = minimized && done && panelVisible(uploads.state);
  const { hidePanel } = uploads;
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => {
      if (panelRef.current?.contains(document.activeElement)) focusPage();
      hidePanel();
    }, DONE_MS);
    return () => window.clearTimeout(timer);
  }, [leaving, hidePanel]);

  // El panel y el cocodrilo se sustituyen: si el foco estaba en uno, pasa al botón
  // que lo cambia por el otro. (React no avisa con `blur` de lo que desmonta.)
  const hadFocus = useRef(false);
  useEffect(() => {
    if (!hadFocus.current || document.activeElement !== document.body) return;
    const panel = panelRef.current;
    const toggle = panel?.querySelector<HTMLElement>("[aria-expanded]");
    (toggle ?? panel?.querySelector("button"))?.focus({ preventScroll: true });
  }, [minimized]);

  if (!shown) return null;

  const overall =
    summary.bytesTotal === 0
      ? summary.completed === summary.total
        ? 100
        : 0
      : Math.floor((summary.bytesSent / summary.bytesTotal) * 100);

  const status = [
    `${summary.completed} de ${summary.total} completadas`,
    summary.failed > 0 && `${summary.failed} con error`,
    summary.conflicts > 0 && `${summary.conflicts} con conflicto`,
    summary.active > 0 && `${overall} %`,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <section
      ref={panelRef}
      aria-labelledby={minimized ? undefined : titleId}
      aria-label={minimized ? "Subidas" : undefined}
      data-upload-panel={minimized ? "croc" : "open"}
      onFocus={() => (hadFocus.current = true)}
      onBlur={() => (hadFocus.current = false)}
      className={
        minimized
          ? "pointer-events-none fixed right-4 bottom-[calc(var(--nav-space)+1rem)] z-30 size-13"
          : "fixed inset-x-0 bottom-(--nav-space) z-30 flex max-h-[60dvh] flex-col rounded-t-lg border border-line bg-surface text-fg shadow-lg sm:inset-x-auto sm:bottom-[calc(var(--nav-space)+1rem)] sm:right-4 sm:max-h-[45dvh] sm:w-[26rem] sm:max-w-[calc(100vw-2rem)] sm:rounded-lg"
      }
    >
      <p aria-live="polite" className="sr-only">
        {liveText(items)}
      </p>
      {minimized ? (
        <>
          <button
            type="button"
            aria-label="Mostrar el panel de subidas"
            aria-expanded={false}
            title={status}
            onClick={() => uploads.setMinimized(false)}
            className="pointer-events-auto block size-full rounded-full shadow-lg transition-transform duration-150 hover:scale-105 [html:has([data-selection-bar])_&]:-translate-y-14"
          >
            <UploadCroc progress={overall} still={!items.some(isMoving)} done={done} />
          </button>
          <div className="sr-only">
            <ProgressBar value={overall} label="Progreso total de las subidas" />
          </div>
        </>
      ) : (
        <>
          <header className="flex min-h-14 items-center gap-2 border-b border-line px-3">
            <div className="min-w-0 flex-1">
              <h2 id={titleId} className="text-sm font-semibold">
                Subidas
              </h2>
              <p className="truncate text-xs text-muted">{status}</p>
            </div>
            {summary.completed > 0 && (
              <button
                type="button"
                onClick={uploads.clearCompleted}
                className="min-h-11 shrink-0 rounded-sm px-2 text-xs font-medium text-accent hover:bg-selection sm:min-h-9"
              >
                Limpiar completadas
              </button>
            )}
            {/* Sin nada en curso, el cocodrilo no tendría nada que contar. */}
            {summary.active > 0 && (
              <IconButton
                icon={ChevronDown}
                label="Ocultar el panel de subidas"
                onClick={() => uploads.setMinimized(true)}
                expanded
                controls={listId}
              />
            )}
            <IconButton
              icon={X}
              label="Cerrar el panel de subidas"
              onClick={() => {
                hidePanel();
                focusPage();
              }}
            />
          </header>
          <UploadList id={listId} items={items} className="min-h-0 overflow-y-auto" />
        </>
      )}
    </section>
  );
}
