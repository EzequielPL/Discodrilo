import type { UploadConflict, UploadPolicy } from "@/types/api";

/**
 * Estados de una subida en el panel:
 * - queued: esperando turno (máximo de subidas simultáneas).
 * - uploading: transfiriendo con tus.
 * - paused: detenida por el usuario; se reanuda desde el offset confirmado.
 * - verifying: transferida; se consulta el estado de la publicación.
 * - conflict: el destino apareció al publicar; espera decisión.
 * - resolving: decisión de conflicto enviada (`finish`).
 * - error: fallo con motivo; se puede reintentar.
 * - completed: publicada.
 */
export type ItemStatus =
  | "queued"
  | "uploading"
  | "paused"
  | "verifying"
  | "conflict"
  | "resolving"
  | "error"
  | "completed";

export interface UploadItem {
  /** Identificador local (no el de la subida en el servidor). */
  id: string;
  shareId: string;
  /** Ruta de destino relativa al share. */
  path: string;
  name: string;
  size: number;
  policy: UploadPolicy;
  status: ItemStatus;
  bytesSent: number;
  /** Bytes por segundo (media suavizada); null si no se está transfiriendo. */
  speed: number | null;
  /** Última muestra para calcular la velocidad. */
  sample: { bytes: number; at: number } | null;
  /** Id de la subida en el servidor, cuando ya existe. */
  uploadId: string | null;
  /** Todos los bytes están en el servidor: reintentar consulta el estado, no transfiere. */
  transferred: boolean;
  error: string | null;
  /**
   * Reintento automático de tus en curso (sigue en `uploading`): número de
   * intento y si fue por falta de conexión. Solo informa; no cambia la
   * transferencia. Se borra con el siguiente progreso o al cambiar de estado.
   */
  retrying: { attempt: number; offline: boolean } | null;
  conflict: UploadConflict | null;
  /** Ruta publicada (puede diferir de `path` al renombrar). */
  finalPath: string | null;
}

export interface UploadsState {
  items: UploadItem[];
  /**
   * El panel está oculto tras el cocodrilo (ADR 0027 §95); las subidas siguen. Se
   * abre al añadir otras o si alguna falla o pide una decisión.
   */
  minimized: boolean;
  /** El usuario cerró el panel: tampoco queda el cocodrilo. Vuelve igual (§91). */
  hidden: boolean;
}

export const initialUploadsState: UploadsState = {
  items: [],
  minimized: false,
  hidden: false,
};

export interface NewUpload {
  id: string;
  shareId: string;
  path: string;
  size: number;
  policy: UploadPolicy;
  /** La que ya existe en el servidor y se continúa. */
  uploadId?: string;
}

export type UploadsAction =
  | { type: "add"; uploads: NewUpload[] }
  /** Todos sus bytes están en el servidor: solo falta publicarla, y no hace falta el archivo. */
  | { type: "adopt"; upload: NewUpload; conflict: UploadConflict | null }
  | { type: "start"; id: string }
  | { type: "progress"; id: string; bytes: number; at: number }
  | { type: "created"; id: string; uploadId: string }
  | { type: "retrying"; id: string; attempt: number; offline: boolean }
  | { type: "pause"; id: string }
  | { type: "resume"; id: string }
  | { type: "verify"; id: string }
  | { type: "conflict"; id: string; conflict: UploadConflict; error?: string | null }
  | { type: "resolve"; id: string; policy: UploadPolicy }
  | { type: "complete"; id: string; finalPath: string | null }
  | { type: "fail"; id: string; error: string; transferred?: boolean }
  | { type: "retry"; id: string }
  | { type: "remove"; id: string }
  | { type: "clear-completed" }
  | { type: "minimize"; minimized: boolean }
  | { type: "hide" }
  | { type: "reset" };

/** Ventana mínima entre muestras de velocidad y peso de la nueva muestra. */
const SPEED_WINDOW_MS = 1000;
const SPEED_WEIGHT = 0.3;

function nameOf(path: string): string {
  return path.split("/").filter(Boolean).at(-1) ?? path;
}

function update(
  state: UploadsState,
  id: string,
  change: (item: UploadItem) => UploadItem,
): UploadsState {
  let changed = false;
  const items = state.items.map((item) => {
    if (item.id !== id) return item;
    const next = change(item);
    if (next !== item) changed = true;
    return next;
  });
  return changed ? { ...state, items } : state;
}

function newItem(upload: NewUpload): UploadItem {
  return {
    ...upload,
    name: nameOf(upload.path),
    status: "queued",
    bytesSent: 0,
    speed: null,
    sample: null,
    uploadId: upload.uploadId ?? null,
    transferred: false,
    error: null,
    retrying: null,
    conflict: null,
    finalPath: null,
  };
}

/** Como `update`, y abre el panel: la subida necesita al usuario. */
function reveal(
  state: UploadsState,
  id: string,
  change: (item: UploadItem) => UploadItem,
): UploadsState {
  const next = update(state, id, change);
  return next === state ? state : { ...next, minimized: false, hidden: false };
}

/**
 * Abre el panel tras el cocodrilo cuando ya no queda nada en marcha y algo espera
 * al usuario (lo ocultó después del fallo): no es un final con ✓.
 */
function settle(state: UploadsState): UploadsState {
  const waiting = state.items.some((item) => item.status === "error" || item.status === "conflict");
  return state.minimized && waiting && !state.items.some(isMoving)
    ? { ...state, minimized: false }
    : state;
}

export function uploadsReducer(state: UploadsState, action: UploadsAction): UploadsState {
  switch (action.type) {
    case "add":
      return {
        ...state,
        minimized: false,
        hidden: false,
        items: [...state.items, ...action.uploads.map(newItem)],
      };
    case "adopt":
      return {
        ...state,
        minimized: false,
        hidden: false,
        items: [
          ...state.items,
          {
            ...newItem(action.upload),
            status: "resolving",
            bytesSent: action.upload.size,
            transferred: true,
            conflict: action.conflict,
          },
        ],
      };
    case "start":
      return update(state, action.id, (item) =>
        item.status === "queued"
          ? { ...item, status: "uploading", error: null, retrying: null, speed: null, sample: null }
          : item,
      );
    case "progress":
      return update(state, action.id, (item) => {
        if (item.status !== "uploading") return item;
        const { bytes, at } = action;
        // Vuelve a llegar progreso: el reintento automático salió bien.
        const retrying = null;
        if (!item.sample) return { ...item, bytesSent: bytes, retrying, sample: { bytes, at } };
        const elapsed = at - item.sample.at;
        if (elapsed < SPEED_WINDOW_MS) return { ...item, bytesSent: bytes, retrying };
        const instant = (Math.max(0, bytes - item.sample.bytes) * 1000) / elapsed;
        const speed =
          item.speed === null ? instant : item.speed * (1 - SPEED_WEIGHT) + instant * SPEED_WEIGHT;
        return { ...item, bytesSent: bytes, retrying, speed, sample: { bytes, at } };
      });
    case "retrying":
      return update(state, action.id, (item) =>
        item.status === "uploading"
          ? {
              ...item,
              retrying: { attempt: action.attempt, offline: action.offline },
              speed: null,
              sample: null,
            }
          : item,
      );
    case "created":
      return update(state, action.id, (item) => ({ ...item, uploadId: action.uploadId }));
    case "pause":
      return update(state, action.id, (item) =>
        item.status === "uploading" || item.status === "queued"
          ? { ...item, status: "paused", retrying: null, speed: null, sample: null }
          : item,
      );
    case "resume":
      return update(state, action.id, (item) =>
        item.status === "paused" ? { ...item, status: "queued" } : item,
      );
    case "verify":
      return update(state, action.id, (item) => ({
        ...item,
        status: "verifying",
        retrying: null,
        transferred: true,
        bytesSent: item.size,
        speed: null,
        sample: null,
        error: null,
      }));
    case "conflict":
      return reveal(state, action.id, (item) => ({
        ...item,
        status: "conflict",
        transferred: true,
        conflict: action.conflict,
        error: action.error ?? null,
      }));
    case "resolve":
      return update(state, action.id, (item) => ({
        ...item,
        status: "resolving",
        policy: action.policy,
        error: null,
      }));
    case "complete":
      return settle(
        update(state, action.id, (item) => ({
          ...item,
          status: "completed",
          retrying: null,
          transferred: true,
          bytesSent: item.size,
          speed: null,
          sample: null,
          error: null,
          conflict: null,
          finalPath: action.finalPath,
        })),
      );
    case "fail":
      return reveal(state, action.id, (item) => ({
        ...item,
        status: "error",
        retrying: null,
        speed: null,
        sample: null,
        error: action.error,
        transferred: action.transferred ?? item.transferred,
      }));
    case "retry":
      return update(state, action.id, (item) =>
        item.status === "error" ? { ...item, status: "queued", error: null } : item,
      );
    case "remove":
      return settle({ ...state, items: state.items.filter((item) => item.id !== action.id) });
    case "clear-completed":
      return { ...state, items: state.items.filter((item) => item.status !== "completed") };
    case "minimize":
      return { ...state, minimized: action.minimized };
    case "hide":
      return { ...state, hidden: true };
    case "reset":
      return initialUploadsState;
  }
}

/** Si toca mostrar el panel o su cocodrilo (fuera de «Transferencias»). */
export function panelVisible(state: UploadsState): boolean {
  return state.items.length > 0 && !state.hidden;
}

/** Estados que justifican avisar antes de cerrar la pestaña. */
export function isActive(item: UploadItem): boolean {
  return item.status !== "completed" && item.status !== "error";
}

/** Avanza sola: ni en pausa ni a la espera del usuario. */
export function isMoving(item: UploadItem): boolean {
  return isActive(item) && item.status !== "paused" && item.status !== "conflict";
}

export interface UploadsSummary {
  total: number;
  active: number;
  completed: number;
  failed: number;
  conflicts: number;
  bytesSent: number;
  bytesTotal: number;
}

export function summarize(items: UploadItem[]): UploadsSummary {
  const summary: UploadsSummary = {
    total: items.length,
    active: 0,
    completed: 0,
    failed: 0,
    conflicts: 0,
    bytesSent: 0,
    bytesTotal: 0,
  };
  for (const item of items) {
    if (item.status === "completed") summary.completed += 1;
    else if (item.status === "error") summary.failed += 1;
    else if (item.status === "conflict") summary.conflicts += 1;
    if (isActive(item)) summary.active += 1;
    summary.bytesSent += item.bytesSent;
    summary.bytesTotal += item.size;
  }
  return summary;
}

/** Segundos restantes estimados, o null si aún no hay velocidad. */
export function remainingSeconds(item: UploadItem): number | null {
  if (item.status !== "uploading" || !item.speed || item.speed <= 0) return null;
  return Math.max(0, (item.size - item.bytesSent) / item.speed);
}
