import { CircleAlert, CircleCheck, Info, X, type LucideIcon } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";
import { ToastSpaceContext, useMeasureToastSpace } from "./toastSpace";

export type ToastTone = "success" | "error" | "info";

export interface ToastAction {
  label: string;
  icon?: LucideIcon;
  onClick: () => void;
}

interface ToastItem {
  id: number;
  tone: ToastTone;
  message: string;
  action?: ToastAction;
}

export interface ToastApi {
  /** Con una acción opcional («Deshacer»), que cierra el aviso al pulsarla. */
  success: (message: string, action?: ToastAction) => void;
  error: (message: string) => void;
  /** Algo que saber, con una acción opcional. */
  info: (message: string, action?: ToastAction) => void;
}

/** Duración en pantalla: los que hay que leer o pulsar se quedan más. */
export const TOAST_DURATION: Record<ToastTone, number> = { success: 5000, error: 9000, info: 9000 };
/** Con una acción: hay que leer, decidir y llegar al botón. */
export const TOAST_ACTION_DURATION = 10_000;
/** Lo que tarda en irse; igual que la transición de salida. */
export const TOAST_EXIT = 200;
const MAX_VISIBLE = 4;
/** Desplazamiento con el dedo, como parte del ancho, a partir del cual se cierra. */
const SWIPE_CLOSE = 0.35;

const TONES: Record<ToastTone, { icon: LucideIcon; label: string; text: string; bar: string }> = {
  success: { icon: CircleCheck, label: "Hecho", text: "text-accent", bar: "bg-accent" },
  error: { icon: CircleAlert, label: "Error", text: "text-danger", bar: "bg-danger" },
  info: { icon: Info, label: "Aviso", text: "text-accent", bar: "bg-accent" },
};

const ToastContext = createContext<ToastApi | null>(null);

/**
 * Avisos (toasts) de éxito, error e información (REQUIREMENTS §7), con las ideas de
 * react-toastify (ADR 0027 §96): barra con el tiempo que queda, que se detiene con el
 * ratón o el foco encima, y deslizar para quitarlos. Dos regiones vivas que
 * existen desde el principio para que los lectores de pantalla anuncien lo que
 * se añade: errores con `aria-live="assertive"` y el resto con `"polite"`. En
 * móvil salen arriba, bajo la cabecera, para no tapar lo que vive abajo (menú, barra
 * de selección, botón flotante de subida, panel de subidas); en escritorio, encima del
 * panel de subidas y de la barra de cambios sin guardar. Sin
 * role="status"/"alert" en el contenedor vacío, para no confundirlo con los
 * mensajes de la página (y, sin rol, tampoco admite `aria-label`). Se apilan,
 * se cierran solos y también con su botón.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const stackRef = useRef<HTMLDivElement>(null);
  const space = useMeasureToastSpace(stackRef, items.length > 0);

  const remove = useCallback((id: number) => {
    setItems((current) => current.filter((item) => item.id !== id));
  }, []);

  const api = useMemo<ToastApi>(() => {
    const push = (tone: ToastTone, message: string, action?: ToastAction) => {
      const id = nextId.current++;
      setItems((current) => [...current, { id, tone, message, action }].slice(-MAX_VISIBLE));
    };
    return {
      success: (message, action) => push("success", message, action),
      error: (message) => push("error", message),
      info: (message, action) => push("info", message, action),
    };
  }, []);

  return (
    <ToastContext.Provider value={api}>
      <ToastSpaceContext.Provider value={space}>{children}</ToastSpaceContext.Provider>
      <div
        ref={stackRef}
        className="pointer-events-none fixed inset-x-4 top-20 z-50 flex flex-col items-stretch gap-3 sm:inset-x-auto sm:top-auto sm:bottom-[calc(max(var(--upload-panel-space,0px),var(--nav-space))+var(--save-bar-space,0px)+1rem)] sm:right-4 sm:w-88"
      >
        <ToastRegion
          live="polite"
          items={items.filter((item) => item.tone !== "error")}
          onRemove={remove}
        />
        <ToastRegion
          live="assertive"
          items={items.filter((item) => item.tone === "error")}
          onRemove={remove}
        />
      </div>
    </ToastContext.Provider>
  );
}

function ToastRegion({
  live,
  items,
  onRemove,
}: {
  live: "polite" | "assertive";
  items: ToastItem[];
  onRemove: (id: number) => void;
}) {
  return (
    <div
      aria-live={live}
      aria-relevant="additions"
      data-testid={`toasts-${live}`}
      className="flex flex-col gap-3 empty:hidden"
    >
      {items.map((item) => (
        <Toast key={item.id} item={item} onRemove={onRemove} />
      ))}
    </div>
  );
}

function Toast({ item, onRemove }: { item: ToastItem; onRemove: (id: number) => void }) {
  const { id, tone, message, action } = item;
  const { icon: Icon, label, text, bar } = TONES[tone];
  const duration = action ? TOAST_ACTION_DURATION : TOAST_DURATION[tone];
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const hidden = usePageHidden();
  const swipe = useSwipe(() => setLeaving(true));
  const paused = hovered || focused || hidden || swipe.dragging;

  // La cuenta atrás es un temporizador, no la animación de la barra: con movimiento
  // reducido no hay animación. Al detenerse guarda lo que falta.
  const remaining = useRef(duration);
  useEffect(() => {
    if (paused || leaving) return;
    const started = Date.now();
    const timer = window.setTimeout(() => setLeaving(true), remaining.current);
    return () => {
      window.clearTimeout(timer);
      remaining.current = Math.max(0, remaining.current - (Date.now() - started));
    };
  }, [paused, leaving]);

  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => onRemove(id), TOAST_EXIT);
    return () => window.clearTimeout(timer);
  }, [leaving, id, onRemove]);

  return (
    <div
      // Solo el ratón: en táctil no hay salida tras un toque y se quedaría detenido.
      onPointerEnter={(event) => setHovered(event.pointerType !== "touch")}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      {...swipe.handlers}
      style={swipe.offset ? { translate: `${swipe.offset}px`, opacity: swipe.opacity } : undefined}
      // Entra desde arriba en móvil y desde la derecha en escritorio, y sale por la derecha.
      className={`pointer-events-auto relative flex touch-pan-y items-start gap-3 overflow-hidden rounded-sm border border-line bg-surface py-3 pr-2 pl-4 text-sm text-fg shadow-lg ${
        swipe.dragging ? "" : "transition-[translate,opacity] duration-200 ease-out"
      } starting:-translate-y-4 starting:opacity-0 sm:starting:translate-x-8 sm:starting:translate-y-0 ${
        leaving ? "translate-x-8 opacity-0" : ""
      }`}
    >
      <Icon aria-hidden="true" className={`mt-1.5 size-5 shrink-0 ${text}`} />
      <div className="min-w-0 flex-1 self-center">
        <p className="py-1 break-words">
          <span className="sr-only">{label}: </span>
          {message}
        </p>
        {/* Debajo del texto: el mensaje conserva el ancho y el botón queda lejos de «Cerrar». */}
        {action && (
          <button
            type="button"
            onClick={() => {
              // Mientras se va sigue ahí: un doble clic no repite la acción.
              if (leaving) return;
              setLeaving(true);
              action.onClick();
            }}
            className="-ml-2 inline-flex min-h-11 items-center gap-2 rounded-sm px-2 font-semibold text-accent hover:bg-selection sm:min-h-8"
          >
            {action.icon && <action.icon aria-hidden="true" className="size-4" />}
            {action.label}
          </button>
        )}
      </div>
      <button
        type="button"
        onClick={() => setLeaving(true)}
        aria-label="Cerrar aviso"
        className="-my-1.5 inline-flex size-11 shrink-0 items-center justify-center rounded-sm text-muted hover:bg-selection hover:text-fg sm:my-0 sm:size-8"
      >
        <X aria-hidden="true" className="size-4" />
      </button>
      {/* Tiempo que queda. Decorativa; sin animación no dice nada y se quita. */}
      <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-1 bg-line motion-reduce:hidden">
        <span
          data-testid="toast-tiempo"
          className={`toast-time block h-full origin-left ${bar}`}
          style={{
            animationDuration: `${duration}ms`,
            animationPlayState: paused || leaving ? "paused" : "running",
          }}
        />
      </span>
    </div>
  );
}

/** Con la pestaña oculta el tiempo no corre: el aviso no se pierde sin verlo. */
function usePageHidden() {
  const [hidden, setHidden] = useState(() => document.hidden);
  useEffect(() => {
    const update = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  return hidden;
}

/** Deslizar a un lado para cerrar, solo con el dedo (con el ratón se selecciona texto). */
function useSwipe(onClose: () => void) {
  const start = useRef<{ x: number; width: number } | null>(null);
  const [offset, setOffset] = useState(0);
  const [dragging, setDragging] = useState(false);

  function release(event: PointerEvent, cancelled: boolean) {
    const from = start.current;
    if (!from) return;
    start.current = null;
    setDragging(false);
    const moved = event.clientX - from.x;
    if (!cancelled && Math.abs(moved) > from.width * SWIPE_CLOSE) {
      // Sale por el lado hacia el que se deslizó.
      setOffset(Math.sign(moved) * from.width);
      onClose();
    } else setOffset(0);
  }

  return {
    offset,
    dragging,
    opacity: Math.max(0, 1 - Math.abs(offset) / 300),
    handlers: {
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        if (event.pointerType !== "touch") return;
        start.current = { x: event.clientX, width: event.currentTarget.offsetWidth };
        setDragging(true);
      },
      onPointerMove: (event: PointerEvent) => {
        if (start.current) setOffset(event.clientX - start.current.x);
      },
      onPointerUp: (event: PointerEvent) => release(event, false),
      onPointerCancel: (event: PointerEvent) => release(event, true),
    },
  };
}

/** Acceso a los avisos; requiere un ToastProvider por encima (AppShell). */
export function useToast(): ToastApi {
  const toast = useContext(ToastContext);
  if (!toast) throw new Error("useToast fuera de ToastProvider");
  return toast;
}
