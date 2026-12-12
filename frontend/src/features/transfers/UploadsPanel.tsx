import {
  ChevronDown,
  ChevronUp,
  CircleAlert,
  CircleCheck,
  FileUp,
  Pause,
  Play,
  RotateCcw,
  TriangleAlert,
  X,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { formatBytes } from "@/lib/format";
import type { UploadConflict, UploadPolicy } from "@/types/api";
import { CONFLICT_MESSAGES } from "./errors";
import { remainingSeconds, summarize, type ItemStatus, type UploadItem } from "./state";
import { useUploads } from "./UploadsProvider";

/** Elementos que se pintan a la vez; el resto se resume (una carpeta puede traer miles). */
const MAX_VISIBLE = 100;

/** Orden en el panel: primero lo que pide atención, al final lo completado. */
const PRIORITY: Record<ItemStatus, number> = {
  conflict: 0,
  error: 1,
  uploading: 2,
  verifying: 3,
  resolving: 3,
  paused: 4,
  queued: 5,
  completed: 6,
};

/** Acciones posibles ante cada tipo de conflicto al publicar. */
const CONFLICT_ACTIONS: Record<UploadConflict, UploadPolicy[]> = {
  exists: ["replace", "rename"],
  is_directory: ["rename"],
  name_too_long: ["replace"],
  // Una carpeta de la ruta es un archivo: se puede reintentar tras arreglarlo.
  parent_occupied: ["fail"],
};

const POLICY_LABELS: Record<UploadPolicy, string> = {
  replace: "Reemplazar",
  rename: "Renombrar",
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

function statusText(item: UploadItem): string {
  const pct = `${percent(item)} %`;
  switch (item.status) {
    case "queued":
      return "En cola";
    case "uploading": {
      const parts = [pct, `${formatBytes(item.bytesSent)} de ${formatBytes(item.size)}`];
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
function liveText(items: UploadItem[]): string {
  const summary = summarize(items);
  if (summary.total === 0) return "";
  const parts = [`${summary.completed} de ${summary.total} completadas`];
  if (summary.failed) parts.push(`${summary.failed} con error`);
  if (summary.conflicts) parts.push(`${summary.conflicts} con conflicto pendiente`);
  return `Subidas: ${parts.join(", ")}.`;
}

/**
 * Panel de subidas (§7): progreso, velocidad, tiempo restante, pausa, reintento,
 * error con motivo, conflicto pendiente, completado y minimizado. Vive en el
 * layout autenticado y lee el estado global, así que sobrevive a la navegación.
 * «Transferencias» del menú lateral lo abre y despliega aunque esté vacío (ADR 0027 §8).
 */
export function UploadsPanel() {
  const uploads = useUploads();
  const { items, minimized, shown, focusRequest } = uploads.state;
  const titleId = useId();
  const listId = useId();
  const panelRef = useRef<HTMLElement>(null);
  const visibleNow = items.length > 0 || shown;

  // Abierto desde el menú: el foco pasa al panel para que el teclado llegue a él.
  useEffect(() => {
    if (focusRequest > 0) panelRef.current?.focus();
  }, [focusRequest]);

  if (!visibleNow) return null;

  const summary = summarize(items);
  const overall =
    summary.bytesTotal === 0
      ? summary.completed === summary.total
        ? 100
        : 0
      : Math.floor((summary.bytesSent / summary.bytesTotal) * 100);
  const visible = items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => PRIORITY[a.item.status] - PRIORITY[b.item.status] || a.index - b.index)
    .slice(0, MAX_VISIBLE)
    .map(({ item }) => item);
  const hidden = items.length - visible.length;

  function closeAll() {
    for (const item of items) {
      if (item.status !== "completed") void uploads.cancel(item.id);
    }
    uploads.clearCompleted();
    uploads.hidePanel();
  }

  return (
    <section
      ref={panelRef}
      tabIndex={-1}
      aria-labelledby={titleId}
      data-upload-panel=""
      className="fixed inset-x-0 bottom-0 z-30 flex max-h-[70dvh] flex-col rounded-t-lg border border-line bg-surface text-fg shadow-lg sm:inset-x-auto sm:bottom-4 sm:left-4 sm:max-h-[60dvh] sm:w-[26rem] sm:rounded-lg"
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
            {summary.total === 0 && "Sin subidas"}
            {summary.total > 0 && `${summary.completed} de ${summary.total} completadas`}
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
        {items.length > 0 && (
          <IconButton
            icon={minimized ? ChevronUp : ChevronDown}
            label={minimized ? "Expandir el panel de subidas" : "Minimizar el panel de subidas"}
            onClick={() => uploads.setMinimized(!minimized)}
            expanded={!minimized}
            controls={listId}
          />
        )}
        {summary.active === 0 && (
          <IconButton icon={X} label="Cerrar el panel de subidas" onClick={closeAll} />
        )}
      </header>
      {items.length === 0 ? (
        <p className="px-3 py-4 text-sm text-muted">No hay subidas en curso.</p>
      ) : minimized ? (
        <ProgressBar value={overall} label="Progreso total de las subidas" thin />
      ) : (
        <ul id={listId} className="flex min-h-0 flex-col divide-y divide-line overflow-y-auto">
          {visible.map((item) => (
            <UploadRow key={item.id} item={item} />
          ))}
          {hidden > 0 && (
            <li className="px-3 py-2 text-xs text-muted">… y {hidden} más.</li>
          )}
        </ul>
      )}
    </section>
  );
}

function UploadRow({ item }: { item: UploadItem }) {
  const uploads = useUploads();
  const folder = folderOf(item.path);
  const Icon: LucideIcon =
    item.status === "completed"
      ? CircleCheck
      : item.status === "error"
        ? CircleAlert
        : item.status === "conflict"
          ? TriangleAlert
          : FileUp;
  const tone =
    item.status === "completed"
      ? "text-accent"
      : item.status === "error"
        ? "text-danger"
        : item.status === "conflict"
          ? "text-warning"
          : "text-muted";
  const busy = item.status === "verifying" || item.status === "resolving";

  return (
    <li className="flex flex-col gap-1.5 px-3 py-2" aria-busy={busy || undefined}>
      <div className="flex items-start gap-2">
        <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${tone}`} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium" title={item.path}>
            {item.name}
          </p>
          {folder && <p className="truncate text-xs text-muted">{folder}</p>}
          <p
            className={`break-words text-xs ${item.status === "error" ? "text-danger" : "text-muted"}`}
          >
            {statusText(item)}
          </p>
          {item.status === "conflict" && item.error && (
            <p className="text-xs text-danger">{item.error}</p>
          )}
        </div>
        <div className="flex shrink-0 items-center">
          {(item.status === "uploading" || item.status === "queued") && (
            <IconButton icon={Pause} label={`Pausar ${item.name}`} onClick={() => uploads.pause(item.id)} />
          )}
          {item.status === "paused" && (
            <IconButton icon={Play} label={`Reanudar ${item.name}`} onClick={() => uploads.resume(item.id)} />
          )}
          {item.status === "error" && (
            <IconButton
              icon={RotateCcw}
              label={`Reintentar ${item.name}`}
              onClick={() => uploads.retry(item.id)}
            />
          )}
          {item.status !== "completed" && item.status !== "conflict" && !busy && (
            <IconButton icon={X} label={`Cancelar ${item.name}`} onClick={() => void uploads.cancel(item.id)} />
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
            onClick={() => void uploads.cancel(item.id)}
            className="min-h-11 rounded-sm border border-line px-3 text-xs font-medium text-fg hover:bg-selection sm:min-h-9"
          >
            Cancelar
          </button>
        </div>
      )}
      {item.status !== "completed" && item.status !== "conflict" && (
        <div className="pl-6">
          <ProgressBar value={percent(item)} label={`Progreso de ${item.name}`} />
        </div>
      )}
    </li>
  );
}

function ProgressBar({ value, label, thin = false }: { value: number; label: string; thin?: boolean }) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      aria-valuetext={`${value} %`}
      className={`w-full overflow-hidden bg-line ${thin ? "h-1" : "h-1.5 rounded-full"}`}
    >
      <div
        className="h-full bg-accent transition-[width] duration-150"
        style={{ width: `${value}%` }}
      />
    </div>
  );
}

function IconButton({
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
