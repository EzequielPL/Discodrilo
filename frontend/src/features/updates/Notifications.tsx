import { Bell, CircleArrowUp, ExternalLink } from "lucide-react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";
import { Alert } from "@/components/ui/Alert";
import { Button, buttonClass } from "@/components/ui/Button";
import { Loading, QueryError } from "@/components/ui/QueryState";
import { useCurrentUser } from "@/features/auth/session";
import { formatDay } from "@/lib/format";
import type { UpdateStatus } from "@/types/api";
import { useUpdatesUi } from "./context";
import { FAILED, UNCHANGED } from "./messages";
import { useUpdates } from "./queries";

type Props =
  /** Un elemento más del menú lateral; `open`: desplegado, con su texto. */
  | { variant: "sidebar"; open: boolean; className: string }
  /** Botón de icono en la cabecera de móvil. */
  | { variant: "header" };

/**
 * «Notificaciones» (ADR 0031): abre un panel junto al menú o, en móvil, bajo la
 * cabecera. Por ahora solo avisa de versiones nuevas, que son cosa del admin.
 */
export function NotificationsButton(props: Props) {
  const me = useCurrentUser();
  const { unread, panelOpen, setPanelOpen } = useUpdatesUi();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  if (me.role !== "admin") return null;

  const sidebar = props.variant === "sidebar";
  const labelled = sidebar && props.open;
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={panelOpen}
        aria-controls={panelOpen ? panelId : undefined}
        title={labelled ? undefined : "Notificaciones"}
        onClick={() => setPanelOpen(!panelOpen)}
        className={
          sidebar
            ? `${props.className} aria-expanded:bg-selection`
            : buttonClass("secondary", "relative size-11 shrink-0 px-0!")
        }
      >
        <Bell aria-hidden="true" className={`shrink-0 ${sidebar ? "size-4" : "size-5"}`} />
        <span className={labelled ? "min-w-0 flex-1 truncate" : "sr-only"}>Notificaciones</span>
        {unread && (
          // Como el contador de Transferencias: contraído, sobre la esquina del icono.
          <span
            className={`inline-flex min-w-5 items-center justify-center rounded-full bg-accent px-1.5 text-xs font-semibold text-on-accent tabular-nums ${labelled ? "" : "absolute top-0 right-0"}`}
          >
            1<span className="sr-only"> nueva</span>
          </span>
        )}
      </button>
      {panelOpen && (
        <Panel
          id={panelId}
          buttonRef={buttonRef}
          beside={sidebar}
          onClose={() => setPanelOpen(false)}
        />
      )}
    </>
  );
}

function Panel({
  id,
  buttonRef,
  beside,
  onClose,
}: {
  id: string;
  buttonRef: RefObject<HTMLButtonElement | null>;
  /** Al lado del menú, a la altura del botón; si no, bajo la cabecera. */
  beside: boolean;
  onClose: () => void;
}) {
  const updates = useUpdates();
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const position = useBeside(ref, buttonRef, beside);

  // El foco vuelve al botón; un diálogo que se abra después lo devolverá ahí.
  function close() {
    onClose();
    buttonRef.current?.focus();
  }

  useEffect(() => {
    ref.current?.focus();
  }, []);

  useEffect(() => {
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (!ref.current?.contains(target) && !buttonRef.current?.contains(target)) onClose();
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [buttonRef, onClose]);

  return (
    // `fixed`: la columna del menú recorta lo que se sale de ella.
    <div
      ref={ref}
      id={id}
      role="dialog"
      aria-labelledby={titleId}
      tabIndex={-1}
      style={position}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        close();
      }}
      onBlur={(event) => {
        // Al salir con Tab. Sin destino (otra ventana) se queda abierto.
        const to = event.relatedTarget;
        if (to && !event.currentTarget.contains(to) && to !== buttonRef.current) onClose();
      }}
      className={`fixed z-40 flex max-h-[calc(100dvh-1rem)] flex-col gap-3 overflow-y-auto rounded-lg border border-line bg-surface p-4 text-sm whitespace-normal text-fg shadow-lg outline-none transition-opacity duration-150 ease-out starting:opacity-0 ${
        beside ? "w-88" : "inset-x-4 top-[calc(var(--spacing-header)+0.5rem)]"
      }`}
    >
      <h2 id={titleId} className="text-base font-semibold">
        Notificaciones
      </h2>
      {updates.data ? (
        <Content status={updates.data} onAction={close} />
      ) : updates.isError ? (
        <QueryError error={updates.error} onRetry={() => void updates.refetch()} />
      ) : (
        <Loading />
      )}
    </div>
  );
}

/** Posición junto al menú: a la altura del botón y, si no cabe, más arriba. */
function useBeside(
  ref: RefObject<HTMLDivElement | null>,
  buttonRef: RefObject<HTMLButtonElement | null>,
  enabled: boolean,
): CSSProperties | undefined {
  const [position, setPosition] = useState<CSSProperties>();
  useLayoutEffect(() => {
    const panel = ref.current;
    const button = buttonRef.current;
    if (!enabled || !panel || !button) return;
    const place = () => {
      const anchor = button.getBoundingClientRect();
      const menu = (button.closest("nav") ?? button).getBoundingClientRect();
      const top = Math.max(8, Math.min(anchor.top, window.innerHeight - panel.offsetHeight - 8));
      setPosition({ top, left: menu.right + 8 });
    };
    place();
    window.addEventListener("resize", place);
    // El contenido puede llegar después.
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(place) : null;
    observer?.observe(panel);
    return () => {
      window.removeEventListener("resize", place);
      observer?.disconnect();
    };
  }, [ref, buttonRef, enabled]);
  return enabled ? position : undefined;
}

function Content({ status, onAction }: { status: UpdateStatus; onAction: () => void }) {
  const latest = status.latest;
  if (!status.enabled || !status.update_available || !latest) {
    return (
      <p className="text-muted">
        {status.enabled
          ? "No hay notificaciones."
          : "Los avisos de versiones nuevas están desactivados en Ajustes."}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="flex size-9 shrink-0 items-center justify-center rounded-full bg-selection text-accent"
        >
          <CircleArrowUp className="size-5" />
        </span>
        <div className="min-w-0">
          <p className="font-medium">Discodrilo {latest.version} disponible</p>
          <p className="text-muted">
            Publicada el {formatDay(latest.published_at)}. Tienes la {status.current_version}.
          </p>
        </div>
      </div>
      <UpdateActions status={status} onAction={onAction} />
    </div>
  );
}

/** Qué hacer con la versión nueva: lo comparten el panel y Ajustes. */
export function UpdateActions({ status, onAction }: { status: UpdateStatus; onAction?: () => void }) {
  const { showHowTo, confirmInstall } = useUpdatesUi();
  const ready = status.installer.state === "ready";
  const result = status.installer.last_result;
  return (
    <>
      {result && (
        <Alert tone={result === "failed" ? "error" : "info"}>
          {result === "failed" ? FAILED : UNCHANGED}
        </Alert>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          onClick={() => {
            onAction?.();
            if (ready) confirmInstall();
            else showHowTo();
          }}
        >
          {ready ? "Actualizar" : "Cómo actualizar"}
        </Button>
        {status.latest && (
          <a
            href={status.latest.url}
            target="_blank"
            rel="noreferrer"
            className={buttonClass("secondary")}
          >
            Ver novedades
            <ExternalLink aria-hidden="true" className="size-4 text-muted" />
            <span className="sr-only"> (se abre en GitHub, en otra pestaña)</span>
          </a>
        )}
      </div>
    </>
  );
}
