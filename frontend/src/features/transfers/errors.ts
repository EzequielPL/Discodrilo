import { ApiError, NetworkError } from "@/lib/api";
import type { UploadConflict, UploadPlanStatus } from "@/types/api";

/** Respuesta de error mínima: la de tus-js-client (`DetailedError`) o la de `request`. */
export interface ErrorInfo {
  /** null si no hubo respuesta (red caída). */
  status: number | null;
  code: string | null;
  /** Método de la petición tus que falló (`POST` crea, `PATCH` envía), si se conoce. */
  method?: string | null;
}

/** Motivo legible de un fallo de subida (RF-5: disco lleno, sin permiso, solo lectura…). */
export function uploadErrorMessage({ status, code, method = null }: ErrorInfo): string {
  if (status === null || status === 0) return "Sin conexión con el servidor";
  if (status === 507 || code === "INSUFFICIENT_STORAGE") return "Disco lleno";
  if (code === "SHARE_READ_ONLY") return "Solo lectura";
  if (status === 401) return "La sesión ha caducado";
  if (status === 403) return "Sin permiso";
  if (code === "CROSS_DEVICE_OPERATION") {
    return "No se puede publicar: hay otro montaje dentro de la carpeta";
  }
  if (code === "TOO_MANY_UPLOADS") {
    return "Tienes demasiadas subidas sin terminar; cancela alguna y reinténtalo";
  }
  if (status === 423 || code === "UPLOAD_LOCKED") {
    return "El servidor aún procesa esta subida; reinténtalo en unos segundos";
  }
  if (status === 408 || code === "TRANSFER_INTERRUPTED") return "La transferencia se interrumpió; reinténtalo";
  if (status === 409) {
    // Al crear (POST), el 409 es otra subida activa hacia el mismo destino; en las
    // demás peticiones, la subida cambió en el servidor (offset o estado).
    return method === "POST"
      ? "Ya hay otra subida en curso hacia este destino; si es tuya, está en Transferencias"
      : "La subida cambió en el servidor; reinténtalo";
  }
  if (status === 404) {
    return "La subida ya no está disponible (caducó, se canceló o se quitó su carpeta)";
  }
  if (status === 413) return "El archivo es demasiado grande";
  if (status === 400) return "Nombre o ruta no válidos";
  if ([502, 503, 504].includes(status)) return "Sin conexión con el servidor";
  return `Error del servidor (${status})`;
}

/** Extrae estado y código de un error de `request` (ApiError / NetworkError). */
export function infoFromApiError(error: unknown): ErrorInfo {
  if (error instanceof ApiError) return { status: error.status, code: error.code };
  if (error instanceof NetworkError) return { status: null, code: null };
  return { status: 0, code: null };
}

interface TusLikeError {
  originalRequest?: { getMethod(): string } | null;
  originalResponse?: { getStatus(): number; getBody(): string } | null;
}

/** Extrae estado y código de un error de tus-js-client. */
export function infoFromTusError(error: unknown): ErrorInfo {
  const tusError = error as TusLikeError | null;
  const response = tusError?.originalResponse;
  if (!response) return { status: null, code: null };
  const method = tusError?.originalRequest?.getMethod() ?? null;
  const status = response.getStatus();
  let code: string | null = null;
  try {
    const parsed = JSON.parse(response.getBody()) as { error?: { code?: unknown } };
    if (typeof parsed.error?.code === "string") code = parsed.error.code;
  } catch {
    code = null;
  }
  return { status, code, method };
}

/** Por qué un archivo del plan no se puede subir. */
export const PLAN_STATUS_MESSAGES: Record<Exclude<UploadPlanStatus, "ok" | "exists">, string> = {
  blocked: "El destino, o una de sus carpetas, está ocupado por algo que no se puede reemplazar (una carpeta, un archivo o un enlace)",
  invalid: "Nombre o ruta no válidos",
  excluded: "Archivo oculto o de sistema: no se sube",
  in_progress: "Ya hay una subida en curso hacia este destino",
};

/** Conflicto al publicar una subida ya transferida. */
export const CONFLICT_MESSAGES: Record<UploadConflict, string> = {
  exists: "Ya existe un archivo con ese nombre",
  is_directory: "Ya existe una carpeta con ese nombre",
  parent_occupied: "Una carpeta de la ruta está ocupada por un archivo",
  name_too_long: "El nombre resultante es demasiado largo",
};
