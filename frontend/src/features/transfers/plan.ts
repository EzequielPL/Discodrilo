import { api } from "@/lib/api";
import type { ExistingFile, UploadPlanStatus } from "@/types/api";
import { PLAN_STATUS_MESSAGES } from "./errors";
import { uploadPath, type PickedFile } from "./files";
import { hasStoredUpload } from "./resume";

/** Máximo de archivos por llamada a upload-plan; si hay más, se trocea. */
export const PLAN_BATCH = 10000;
/**
 * Tamaño máximo estimado del JSON de cada llamada (el servidor admite 8 MiB):
 * 10000 rutas largas pueden superarlo, así que también se trocea por tamaño.
 */
export const PLAN_MAX_BYTES = 4 * 1024 * 1024;

const encoder = new TextEncoder();

/** Trocea en tandas de hasta PLAN_BATCH entradas y unos PLAN_MAX_BYTES de JSON. */
export function planBatches<T extends { path: string; file: File }>(candidates: T[]): T[][] {
  const batches: T[][] = [];
  let batch: T[] = [];
  // `{"files":[` + `]}`
  let bytes = 13;
  for (const candidate of candidates) {
    const entry =
      encoder.encode(JSON.stringify({ path: candidate.path, size: candidate.file.size })).length + 1;
    if (batch.length > 0 && (batch.length >= PLAN_BATCH || bytes + entry > PLAN_MAX_BYTES)) {
      batches.push(batch);
      batch = [];
      bytes = 13;
    }
    batch.push(candidate);
    bytes += entry;
  }
  if (batch.length > 0) batches.push(batch);
  return batches;
}

export interface Candidate {
  file: File;
  /** Ruta de destino relativa al share. */
  path: string;
}

/** Archivo cuyo destino ya existe, con lo que se sabe del que está. */
export interface Conflict extends Candidate {
  existing: ExistingFile | null;
}

export interface Rejected {
  path: string;
  reason: string;
}

/** Resultado del plan, ya clasificado para la interfaz. */
export interface UploadPlanResult {
  /** Sin conflicto: se suben con la política `fail`. */
  ready: Candidate[];
  /** El destino existe: se pregunta con cuál quedarse, o con los dos. */
  conflicts: Conflict[];
  /** No subibles, con su motivo. */
  rejected: Rejected[];
  /** Ocultos o de sistema descartados en el cliente. */
  excluded: number;
  totalSize: number;
  freeSpace: number | null;
}

/**
 * Pide el plan de subida (`POST /shares/{id}/upload-plan`) en tandas de hasta
 * 10000 archivos y unos 4 MiB de JSON, y clasifica cada uno según su estado. Un `in_progress` que este
 * navegador puede reanudar (mismo archivo y destino) se trata como subible.
 */
export async function planUpload(
  shareId: string,
  folder: string,
  files: PickedFile[],
  excluded = 0,
): Promise<UploadPlanResult> {
  const candidates: Candidate[] = files.map(({ file, relativePath }) => ({
    file,
    path: uploadPath(folder, relativePath),
  }));
  const result: UploadPlanResult = {
    ready: [],
    conflicts: [],
    rejected: [],
    excluded,
    totalSize: 0,
    freeSpace: null,
  };

  for (const batch of planBatches(candidates)) {
    const plan = await api.uploadPlan(
      shareId,
      batch.map((candidate) => ({ path: candidate.path, size: candidate.file.size })),
    );
    result.totalSize += plan.total_size;
    result.freeSpace = plan.free_space;
    batch.forEach((candidate, index) => {
      const planned = plan.files[index];
      const status: UploadPlanStatus = planned?.status ?? "invalid";
      if (status === "ok") result.ready.push(candidate);
      else if (status === "exists") {
        result.conflicts.push({ ...candidate, existing: planned?.existing ?? null });
      } else if (status === "in_progress" && hasStoredUpload(shareId, candidate.path, candidate.file)) {
        result.ready.push(candidate);
      } else result.rejected.push({ path: candidate.path, reason: PLAN_STATUS_MESSAGES[status] });
    });
  }
  return result;
}

/** El total supera el espacio libre conocido. */
export function lacksSpace(plan: UploadPlanResult): boolean {
  return plan.freeSpace !== null && plan.totalSize > plan.freeSpace;
}
