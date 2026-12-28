import {
  CircleAlert,
  CircleCheck,
  FileUp,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  TriangleAlert,
  X,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { formatBytes } from "@/lib/format";
import type { UploadConflict, UploadPolicy } from "@/types/api";
import { CONFLICT_MESSAGES } from "./errors";
import { remainingSeconds, summarize, type ItemStatus, type UploadItem } from "./state";
import { useUploads } from "./UploadsProvider";

/** Elementos que se pintan a la vez; el resto se resume (una carpeta puede traer miles). */
export const MAX_VISIBLE = 100;

/**
 * Orden de la lista: primero lo que pide atención, al final lo completado. Lo que está en
 * marcha, en pausa o en cola no cambia de sitio (ADR 0027 §105): el botón que se acaba de
 * pulsar para pausar sigue ahí para reanudar.
 */
const PRIORITY: Record<ItemStatus, number> = {
  conflict: 0,
  error: 1,
  uploading: 2,
  verifying: 2,
  resolving: 2,
  paused: 2,
  queued: 2,
  completed: 3,
};

/** Acciones posibles ante cada tipo de conflicto al publicar. */
export const CONFLICT_ACTIONS: Record<UploadConflict, UploadPolicy[]> = {
  exists: ["replace", "rename"],
  is_directory: ["rename"],
  name_too_long: ["replace"],
  // Una carpeta de la ruta es un archivo: se puede reintentar tras arreglarlo.
  parent_occupied: ["fail"],
};

export const POLICY_LABELS: Record<UploadPolicy, string> = {
  replace: "Reemplazar",
  rename: "Guardar los dos",
  fail: "Reintentar",
};

/** "45 s", "3 min", "1 h 20 min". */
export function formatDuration(seconds: number): string {
  const total = Math.ceil(seconds);
  if (total < 60) return `${total} s`;
  const minutes = Math.ceil(total / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

function percent(item: UploadItem): number {
  if (item.size === 0) return item.status === "completed" ? 100 : 0;
  return Math.min(100, Math.floor((item.bytesSent / item.size) * 100));
}

function nameOf(path: string): string {
  return path.split("/").filter(Boolean).at(-1) ?? path;
}

function folderOf(path: string): string {
  return path.split("/").filter(Boolean).slice(0, -1).join("/");
}

/** Aspecto de cada fila (ADR 0027 §48): el estado no depende solo del color. */
type RowTone = "accent" | "warning" | "danger" | "muted";

const TONE_TEXT: Record<RowTone, string> = {
  accent: "text-accent",
  warning: "text-warning",
  danger: "text-danger",
  muted: "text-muted",
};

function rowLook(item: UploadItem): { icon: LucideIcon; tone: RowTone } {
  if (item.status === "uploading" && item.retrying) return { icon: RotateCw, tone: "warning" };
  switch (item.status) {
    case "completed":
      return { icon: CircleCheck, tone: "accent" };
    case "error":
      return { icon: CircleAlert, tone: "danger" };
    case "conflict":
      return { icon: TriangleAlert, tone: "warning" };
    default:
      return { icon: FileUp, tone: "muted" };
  }
}

function statusText(item: UploadItem): string {
  const pct = `${percent(item)} %`;
  switch (item.status) {
    case "queued":
      return "En cola";
    case "uploading": {
      if (item.retrying) {
        const cause = item.retrying.offline ? "Sin conexión" : "Fallo temporal del servidor";
        return `${cause} · reintentando… (intento ${item.retrying.attempt})`;
      }
      // El porcentaje ya lo da la barra (y su `aria-valuetext`).
      const parts = [`${formatBytes(item.bytesSent)} de ${formatBytes(item.size)}`];
      if (item.speed) parts.push(`${formatBytes(item.speed)}/s`);
      const left = remainingSeconds(item);
      if (left !== null) parts.push(`quedan ${formatDuration(left)}`);
      return parts.join(" · ");
    }
    case "paused":
      return `En pausa · ${pct}`;
    case "verifying":
      return "Publicando…";
    case "resolving":
      return "Aplicando la decisión…";
    case "conflict":
      return `Conflicto pendiente: ${CONFLICT_MESSAGES[item.conflict ?? "exists"]}`;
    case "error":
      return `Error: ${item.error ?? "desconocido"}`;
    case "completed":
      return item.finalPath && item.finalPath !== item.path
        ? `Completado · subido como «${nameOf(item.finalPath)}»`
        : "Completado";
  }
}

/** Resumen para el lector de pantalla: solo cambia con los estados, no con cada byte. */
export function liveText(items: UploadItem[]): string {
  const summary = summarize(items);
  if (summary.total === 0) return "";
  const parts = [`${summary.completed} de ${summary.total} completadas`];
  if (summary.failed) parts.push(`${summary.failed} con error`);
  if (summary.conflicts) parts.push(`${summary.conflicts} con conflicto pendiente`);
  return `Subidas: ${parts.join(", ")}.`;
}

/** Subidas con su estado y sus acciones: en el panel y en «Transferencias» (ADR 0027 §91). */
export function UploadList({
  items,
  id,
  label,
  className = "",
}: {
  items: UploadItem[];
  id?: string;
  label?: string;
  className?: string;
}) {
  const visible = items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => PRIORITY[a.item.status] - PRIORITY[b.item.status] || a.index - b.index)
    .slice(0, MAX_VISIBLE)
    .map(({ item }) => item);
  const rest = items.length - visible.length;
  return (
    <ul id={id} aria-label={label} className={`flex flex-col divide-y divide-line ${className}`}>
      {visible.map((item) => (
        <UploadRow key={item.id} item={item} />
      ))}
      {rest > 0 && <li className="px-3 py-2 text-xs text-muted">… y {rest} más.</li>}
    </ul>
  );
}

function UploadRow({ item }: { item: UploadItem }) {
  const uploads = useUploads();
  const folder = folderOf(item.path);
  const { icon: Icon, tone } = rowLook(item);
  const busy = item.status === "verifying" || item.status === "resolving";
  const canCancel = item.status !== "completed" && !busy;
  const [confirming, setConfirming] = useState(false);
  // Ha terminado con la pregunta abierta: ya no hay nada que cancelar.
  if (confirming && !canCancel) setConfirming(false);
  // Sin barra lo terminado, lo fallido (el motivo manda) y el conflicto.
  const showBar = item.status !== "completed" && item.status !== "conflict" && item.status !== "error";

  /** Pregunta solo si se pierde algo de lo ya subido (ADR 0027 §124). */
  function cancel() {
    if (item.bytesSent > 0 || item.status === "conflict") setConfirming(true);
    else void uploads.cancel(item.id);
  }

  return (
    <li className="flex flex-col gap-1.5 px-3 py-2" aria-busy={busy || undefined}>
      <div className="flex items-start gap-2">
        <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${TONE_TEXT[tone]}`} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium" title={item.path}>
            {item.name}
          </p>
          {folder && <p className="truncate text-xs text-muted">{folder}</p>}
          <p className={`break-words text-xs ${TONE_TEXT[tone]}`}>{statusText(item)}</p>
          {item.status === "conflict" && item.error && (
            <p className="text-xs text-danger">{item.error}</p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {(item.status === "uploading" || item.status === "queued") && (
            <IconButton icon={Pause} label={`Pausar ${item.name}`} onClick={() => uploads.pause(item.id)} />
          )}
          {item.status === "paused" && (
            <IconButton icon={Play} label={`Reanudar ${item.name}`} onClick={() => uploads.resume(item.id)} />
          )}
          {item.status === "error" && (
            // Visible en la fila (no solo un icono): es lo que se espera hacer.
            <button
              type="button"
              onClick={() => uploads.retry(item.id)}
              aria-label={`Reintentar ${item.name}`}
              className="inline-flex min-h-11 items-center gap-1 rounded-sm bg-selection px-2.5 text-xs font-semibold text-accent hover:bg-accent hover:text-on-accent sm:min-h-8"
            >
              <RotateCcw aria-hidden="true" className="size-3.5" />
              Reintentar
            </button>
          )}
          {canCancel && item.status !== "conflict" && (
            <IconButton icon={X} label={`Cancelar ${item.name}`} onClick={cancel} />
          )}
        </div>
      </div>
      {item.status === "conflict" && (
        <div className="flex flex-wrap gap-2 pl-6">
          {CONFLICT_ACTIONS[item.conflict ?? "exists"].map((policy) => (
            <button
              key={policy}
              type="button"
              aria-label={`${POLICY_LABELS[policy]} ${item.name}`}
              onClick={() => void uploads.resolveConflict(item.id, policy)}
              className={`min-h-11 rounded-sm border px-3 text-xs font-medium hover:bg-selection sm:min-h-9 ${
                policy === "replace" ? "border-danger text-danger" : "border-line text-fg"
              }`}
            >
              {POLICY_LABELS[policy]}
            </button>
          ))}
          <button
            type="button"
            aria-label={`Cancelar ${item.name}`}
            onClick={cancel}
            className="min-h-11 rounded-sm border border-line px-3 text-xs font-medium text-fg hover:bg-selection sm:min-h-9"
          >
            Cancelar
          </button>
        </div>
      )}
      {showBar && (
        <div className="pl-6">
          <ProgressBar
            value={percent(item)}
            label={`Progreso de ${item.name}`}
            tone={item.retrying ? "warning" : "accent"}
          />
        </div>
      )}
      {confirming && (
        <ConfirmDialog
          title="Cancelar subida"
          confirmLabel="Cancelar subida"
          cancelLabel="Volver"
          onConfirm={() => {
            setConfirming(false);
            void uploads.cancel(item.id);
          }}
          onCancel={() => setConfirming(false)}
        >
          <p className="wrap-anywhere">
            Se eliminará del servidor lo que ya se ha subido de «{item.name}» (
            {formatBytes(item.bytesSent)} de {formatBytes(item.size)}). El archivo de tu dispositivo
            no se toca.
          </p>
        </ConfirmDialog>
      )}
    </li>
  );
}

export function ProgressBar({
  value,
  label,
  tone = "accent",
}: {
  value: number;
  label: string;
  /** Aviso mientras tus reintenta solo. */
  tone?: "accent" | "warning";
}) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      aria-valuetext={`${value} %`}
      className="h-1.5 w-full overflow-hidden rounded-full bg-line"
    >
      {/* Escala en X en vez de `width`: el avance no recalcula el diseño. */}
      <div
        className={`h-full w-full origin-left transition-transform duration-150 ${tone === "warning" ? "bg-warning" : "bg-accent"}`}
        style={{ transform: `scaleX(${value / 100})` }}
      />
    </div>
  );
}

export function IconButton({
  icon: Icon,
  label,
  onClick,
  expanded,
  controls,
}: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  expanded?: boolean;
  controls?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      aria-expanded={expanded}
      aria-controls={expanded ? controls : undefined}
      className="inline-flex size-11 items-center justify-center rounded-sm text-muted hover:bg-selection hover:text-fg sm:size-9"
    >
      <Icon aria-hidden="true" className="size-4" />
    </button>
  );
}
