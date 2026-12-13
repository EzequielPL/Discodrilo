import { CircleAlert, CircleCheck, X } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

export type ToastTone = "success" | "error";

interface ToastItem {
  id: number;
  tone: ToastTone;
  message: string;
}

export interface ToastApi {
  success: (message: string) => void;
  error: (message: string) => void;
  dismiss: (id: number) => void;
}

/** Duración en pantalla: los errores se quedan más para dar tiempo a leerlos. */
export const TOAST_DURATION: Record<ToastTone, number> = { success: 5000, error: 9000 };
const MAX_VISIBLE = 4;

const ToastContext = createContext<ToastApi | null>(null);

/**
 * Avisos (toasts) de éxito y error (REQUIREMENTS §7). Dos regiones vivas que
 * existen desde el principio para que los lectores de pantalla anuncien lo que
 * se añade: éxitos con `aria-live="polite"` y errores con `"assertive"`. En
 * móvil salen arriba, bajo la cabecera, para no tapar lo que vive abajo (barra
 * de selección, botón flotante de subida, panel de subidas). Sin
 * role="status"/"alert" en el contenedor vacío, para no confundirlo con los
 * mensajes de la página (y, sin rol, tampoco admite `aria-label`). Se apilan,
 * se cierran solos y también con su botón.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const timers = useRef(new Map<number, number>());

  const dismiss = useCallback((id: number) => {
    const timer = timers.current.get(id);
    if (timer !== undefined) window.clearTimeout(timer);
    timers.current.delete(id);
    setItems((current) => current.filter((item) => item.id !== id));
  }, []);

  const push = useCallback(
    (tone: ToastTone, message: string) => {
      const id = nextId.current++;
      setItems((current) => [...current, { id, tone, message }].slice(-MAX_VISIBLE));
      timers.current.set(
        id,
        window.setTimeout(() => dismiss(id), TOAST_DURATION[tone]),
      );
    },
    [dismiss],
  );

  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending.values()) window.clearTimeout(timer);
      pending.clear();
    };
  }, []);

  const api = useMemo<ToastApi>(
    () => ({
      success: (message) => push("success", message),
      error: (message) => push("error", message),
      dismiss,
    }),
    [push, dismiss],
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="pointer-events-none fixed inset-x-4 top-20 z-50 flex flex-col items-stretch gap-2 sm:inset-x-auto sm:top-auto sm:bottom-[calc(var(--upload-panel-space,0px)+1rem)] sm:right-4 sm:w-96">
        <ToastRegion
          live="polite"
          items={items.filter((item) => item.tone === "success")}
          onDismiss={dismiss}
        />
        <ToastRegion
          live="assertive"
          items={items.filter((item) => item.tone === "error")}
          onDismiss={dismiss}
        />
      </div>
    </ToastContext.Provider>
  );
}

function ToastRegion({
  live,
  items,
  onDismiss,
}: {
  live: "polite" | "assertive";
  items: ToastItem[];
  onDismiss: (id: number) => void;
}) {
  return (
    <div
      aria-live={live}
      aria-relevant="additions"
      data-testid={`toasts-${live}`}
      className="flex flex-col gap-2"
    >
      {items.map((item) => (
        <Toast key={item.id} item={item} onDismiss={() => onDismiss(item.id)} />
      ))}
    </div>
  );
}

function Toast({ item, onDismiss }: { item: ToastItem; onDismiss: () => void }) {
  const error = item.tone === "error";
  const Icon = error ? CircleAlert : CircleCheck;
  return (
    <div
      className={`pointer-events-auto flex items-start gap-3 rounded-md border border-l-4 bg-surface px-3 py-2 text-sm text-fg shadow-lg ${
        error ? "border-danger" : "border-accent"
      }`}
    >
      <Icon
        aria-hidden="true"
        className={`mt-0.5 size-4 shrink-0 ${error ? "text-danger" : "text-accent"}`}
      />
      <p className="min-w-0 flex-1 break-words">
        <span className="sr-only">{error ? "Error: " : "Hecho: "}</span>
        {item.message}
      </p>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Cerrar aviso"
        className="-my-1.5 -mr-2 inline-flex size-11 shrink-0 items-center justify-center rounded-sm text-muted hover:text-fg sm:my-0 sm:-mr-1 sm:size-8"
      >
        <X aria-hidden="true" className="size-4" />
      </button>
    </div>
  );
}

/** Acceso a los avisos; requiere un ToastProvider por encima (AppShell). */
export function useToast(): ToastApi {
  const toast = useContext(ToastContext);
  if (!toast) throw new Error("useToast fuera de ToastProvider");
  return toast;
}
