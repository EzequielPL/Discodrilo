import type {
  AllTrashPage,
  AdminShare,
  ApiErrorBody,
  ArchiveTicket,
  BatchResult,
  CreatedMcpToken,
  Credentials,
  Disk,
  EmptyTrashResult,
  Entry,
  EntryPage,
  FolderListing,
  McpToken,
  Me,
  MoveItemResult,
  NewUser,
  RestoreResult,
  Role,
  SearchResult,
  SetupStatus,
  Share,
  SharePermission,
  SortKey,
  SortOrder,
  TrashItemResult,
  TrashPage,
  UnfinishedUpload,
  UpdateStatus,
  UploadHistoryPage,
  UploadInfo,
  UploadPlan,
  UploadPlanFile,
  UploadPolicy,
  UserDetail,
  UserSummary,
} from "@/types/api";

const BASE = "/api/v1";

/** Error de dominio devuelto por el servidor (`{"error":{code,message,request_id}}`). */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId: string | null;
  /** Segundos de `Retry-After` (solo en 429). */
  readonly retryAfter: number | null;

  constructor(
    status: number,
    code: string,
    message: string,
    requestId: string | null = null,
    retryAfter: number | null = null,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.retryAfter = retryAfter;
  }
}

/**
 * El nombre ya está ocupado. Un 409 también avisa de que la carpeta se comparte por
 * separado: eso no se arregla con otro nombre.
 */
export function isNameTaken(error: { code: string; message: string }): boolean {
  return error.code === "CONFLICT" && error.message.startsWith("Ya existe");
}

/** El servidor no responde (red caída, proxy sin backend…). */
export class NetworkError extends Error {
  constructor() {
    super("No se puede conectar con el servidor.");
    this.name = "NetworkError";
  }
}

// Token CSRF de la sesión actual (ADR 0018). Se rellena con GET /me, login o setup.
let csrfToken: string | null = null;

export function setCsrfToken(token: string | null) {
  csrfToken = token;
}

/** Token CSRF vigente, para peticiones que no pasan por `request` (subidas tus). */
export function getCsrfToken(): string | null {
  return csrfToken;
}

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

interface RequestOptions {
  body?: unknown;
  /** Setup y login aún no tienen sesión: basta un valor no vacío. */
  bootstrap?: boolean;
  /** Permite cancelar la petición (TanStack Query pasa la suya). */
  signal?: AbortSignal;
  /** Cabeceras adicionales (p. ej. `Tus-Resumable` al terminar una subida). */
  headers?: Record<string, string>;
}

export async function request<T>(
  method: Method,
  path: string,
  { body, bootstrap = false, signal, headers: extra }: RequestOptions = {},
): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json", ...extra };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (method !== "GET") headers["X-CSRF-Token"] = bootstrap ? "1" : (csrfToken ?? "");

  let response: Response;
  try {
    response = await fetch(BASE + path, {
      method,
      headers,
      credentials: "same-origin",
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (error) {
    // Una cancelación no es un fallo de red: se propaga tal cual.
    if (signal?.aborted) throw error;
    throw new NetworkError();
  }

  if (response.ok) {
    if (response.status === 204) return undefined as T;
    const text = await response.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }
  throw await toError(response);
}

async function toError(response: Response): Promise<Error> {
  let parsed: ApiErrorBody | null = null;
  try {
    parsed = (await response.json()) as ApiErrorBody;
  } catch {
    parsed = null;
  }
  const err = parsed?.error;
  if (!err || typeof err.message !== "string") {
    // Respuesta que no viene del backend (p. ej. un proxy sin servidor detrás).
    if ([502, 503, 504].includes(response.status)) return new NetworkError();
    return new ApiError(
      response.status,
      "INTERNAL",
      `Error inesperado del servidor (${response.status}).`,
    );
  }
  return new ApiError(
    response.status,
    err.code,
    err.message,
    err.request_id ?? null,
    parseRetryAfter(response.headers.get("Retry-After")),
  );
}

function parseRetryAfter(value: string | null): number | null {
  if (value === null) return null;
  const seconds = Number.parseInt(value, 10);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
}

export function isApiError(error: unknown, code?: string): error is ApiError {
  return error instanceof ApiError && (code === undefined || error.code === code);
}

const id = (value: string) => encodeURIComponent(value);

/** `?a=1&b=2` omitiendo los valores vacíos o nulos (salvo `path`, que puede ser ""). */
function query(params: Record<string, string | number | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined) continue;
    if (value === "" && key !== "path") continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

export interface EntriesParams {
  path: string;
  sort: SortKey;
  order: SortOrder;
  cursor?: string | null;
  limit?: number;
}

/**
 * URL de descarga directa de un archivo. Se abre con un enlace para que el navegador
 * la descargue de forma nativa, en streaming y sin pasar por memoria (RF-6).
 */
export function downloadUrl(shareId: string, path: string): string {
  return `${BASE}/shares/${id(shareId)}/download${query({ path })}`;
}

/**
 * Comprueba que un archivo se puede descargar. El enlace lo sigue el navegador, que ante un
 * error guarda la respuesta como «download.json» sin que la web se entere (ADR 0027 §158).
 * `HEAD` no trae cuerpo: el mensaje se pone aquí según el estado.
 */
export async function checkDownload(shareId: string, path: string): Promise<void> {
  let response: Response;
  try {
    response = await fetch(downloadUrl(shareId, path), {
      method: "HEAD",
      credentials: "same-origin",
    });
  } catch {
    throw new NetworkError();
  }
  if (response.ok) return;
  const { status } = response;
  const [code, message] =
    status === 401
      ? ["UNAUTHENTICATED", "La sesión ha caducado."]
      : status === 403
        ? ["FORBIDDEN", "Ya no tienes permiso para descargar este archivo."]
        : status === 404
          ? ["NOT_FOUND", "Este archivo ya no está: se ha movido, renombrado o eliminado."]
          : status === 503
            ? ["SHARE_UNAVAILABLE", "Esta carpeta compartida no está disponible ahora mismo."]
            : ["INTERNAL", "No se pudo descargar el archivo. Inténtalo de nuevo."];
  throw new ApiError(status, code, message);
}

/**
 * URL del visor (ADR 0027): mismo control de acceso que la descarga, pero
 * `inline` y solo para los tipos previsualizables. Se usa en `<img>` y en pdf.js.
 */
export function previewUrl(shareId: string, path: string): string {
  return `${BASE}/shares/${id(shareId)}/preview${query({ path })}`;
}

/**
 * Contenido de un archivo previsualizable como bytes (texto del visor). Los
 * errores llegan como `ApiError` (413 demasiado grande, 415 tipo no admitido…).
 */
export async function fetchPreview(
  shareId: string,
  path: string,
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  let response: Response;
  try {
    response = await fetch(previewUrl(shareId, path), {
      credentials: "same-origin",
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new NetworkError();
  }
  if (!response.ok) throw await toError(response);
  return response.arrayBuffer();
}

/** URL del ZIP preparado (ADR 0019, paso 2). */
export function archiveUrl(shareId: string, archiveId: string): string {
  return `${BASE}/shares/${id(shareId)}/archive/${id(archiveId)}`;
}

export const api = {
  setupStatus: () => request<SetupStatus>("GET", "/setup/status"),
  setup: (body: Credentials) => request<Me>("POST", "/setup", { body, bootstrap: true }),
  login: (body: Credentials) => request<Me>("POST", "/auth/login", { body, bootstrap: true }),
  logout: () => request<void>("POST", "/auth/logout"),

  me: async () => {
    const me = await request<Me>("GET", "/me");
    setCsrfToken(me.csrf_token);
    return me;
  },
  changePassword: (body: { current_password: string; new_password: string }) =>
    request<void>("PUT", "/me/password", { body }),
  tokens: () => request<{ tokens: McpToken[] }>("GET", "/me/tokens"),
  createToken: (name: string) =>
    request<CreatedMcpToken>("POST", "/me/tokens", { body: { name } }),
  revokeToken: (tokenId: string) => request<void>("DELETE", `/me/tokens/${id(tokenId)}`),

  users: () => request<{ users: UserSummary[] }>("GET", "/admin/users"),
  createUser: (body: NewUser) => request<UserDetail>("POST", "/admin/users", { body }),
  user: (userId: string) => request<UserDetail>("GET", `/admin/users/${id(userId)}`),
  updateUser: (userId: string, body: { username?: string; role?: Role }) =>
    request<UserDetail>("PATCH", `/admin/users/${id(userId)}`, { body }),
  deleteUser: (userId: string) => request<void>("DELETE", `/admin/users/${id(userId)}`),
  resetPassword: (userId: string, password: string) =>
    request<void>("PUT", `/admin/users/${id(userId)}/password`, { body: { password } }),
  setPermissions: (userId: string, permissions: SharePermission[]) =>
    request<void>("PUT", `/admin/users/${id(userId)}/permissions`, { body: { permissions } }),
  adminShares: () => request<{ shares: AdminShare[] }>("GET", "/admin/shares"),
  disks: () => request<{ disks: Disk[] }>("GET", "/admin/disks"),
  folders: (mount: string, path: string, signal?: AbortSignal) =>
    request<FolderListing>("GET", `/admin/folders${query({ mount, path })}`, { signal }),
  addShare: (mount: string, path: string) =>
    request<AdminShare>("POST", "/admin/shares", { body: { mount, path } }),
  /** Deja de compartir la carpeta: no borra archivos, permisos ni papelera. */
  removeShare: (shareId: string) => request<void>("DELETE", `/admin/shares/${id(shareId)}`),

  // Versiones nuevas (RF-12, ADR 0031).
  updates: () => request<UpdateStatus>("GET", "/admin/updates"),
  setUpdateNotices: (enabled: boolean) =>
    request<UpdateStatus>("PATCH", "/admin/updates", { body: { enabled } }),
  checkUpdates: () => request<UpdateStatus>("POST", "/admin/updates/check"),

  shares: () => request<{ shares: Share[] }>("GET", "/shares"),
  entries: (shareId: string, params: EntriesParams, signal?: AbortSignal) =>
    request<EntryPage>(
      "GET",
      `/shares/${id(shareId)}/entries${query({ ...params })}`,
      { signal },
    ),
  /** `from`: carpeta por la que empieza; no limita la búsqueda. */
  search: (shareId: string, q: string, from: string, signal?: AbortSignal) =>
    request<SearchResult>("GET", `/shares/${id(shareId)}/search${query({ q, from })}`, { signal }),
  prepareArchive: (shareId: string, paths: string[]) =>
    request<ArchiveTicket>("POST", `/shares/${id(shareId)}/archive`, { body: { paths } }),

  // Gestión (RF-7) y papelera (RF-8).
  createFolder: (shareId: string, path: string, name: string) =>
    request<Entry>("POST", `/shares/${id(shareId)}/folders`, { body: { path, name } }),
  rename: (shareId: string, path: string, newName: string) =>
    request<Entry>("POST", `/shares/${id(shareId)}/rename`, {
      body: { path, new_name: newName },
    }),
  /** `rename`: si el nombre está ocupado, se mueve con otro (ADR 0025 §19). */
  move: (shareId: string, paths: string[], destination: string, onConflict?: "rename") =>
    request<BatchResult<MoveItemResult>>("POST", `/shares/${id(shareId)}/move`, {
      body: { paths, destination, ...(onConflict && { on_conflict: onConflict }) },
    }),
  trash: (shareId: string, paths: string[]) =>
    request<BatchResult<TrashItemResult>>("POST", `/shares/${id(shareId)}/trash`, {
      body: { paths },
    }),
  allTrash: (params: { cursor?: string | null; limit?: number } = {}, signal?: AbortSignal) =>
    request<AllTrashPage>("GET", `/trash${query({ ...params })}`, { signal }),
  trashEntries: (
    shareId: string,
    params: { cursor?: string | null; limit?: number } = {},
    signal?: AbortSignal,
  ) =>
    request<TrashPage>("GET", `/shares/${id(shareId)}/trash${query({ ...params })}`, { signal }),
  restore: (shareId: string, entryId: string) =>
    request<RestoreResult>("POST", `/shares/${id(shareId)}/trash/${id(entryId)}/restore`),
  purgeTrashEntry: (shareId: string, entryId: string) =>
    request<void>("DELETE", `/shares/${id(shareId)}/trash/${id(entryId)}`),
  emptyTrash: (shareId: string) =>
    request<EmptyTrashResult>("DELETE", `/shares/${id(shareId)}/trash`),
  emptyAllTrash: () => request<EmptyTrashResult>("DELETE", "/trash"),

  // Subida reanudable (RF-5, ADR 0026). La transferencia va por tus-js-client.
  uploadPlan: (shareId: string, files: UploadPlanFile[]) =>
    request<UploadPlan>("POST", `/shares/${id(shareId)}/upload-plan`, { body: { files } }),
  upload: (uploadId: string) => request<UploadInfo>("GET", `/uploads/${id(uploadId)}`),
  finishUpload: (uploadId: string, policy: UploadPolicy) =>
    request<UploadInfo>("POST", `/uploads/${id(uploadId)}/finish`, { body: { policy } }),
  cancelUpload: (uploadId: string) =>
    request<void>("DELETE", `/uploads/${id(uploadId)}`, {
      headers: { "Tus-Resumable": "1.0.0" },
    }),
  /** Subidas del usuario sin terminar, desde cualquier navegador. */
  unfinishedUploads: (signal?: AbortSignal) =>
    request<{ uploads: UnfinishedUpload[] }>("GET", "/me/uploads", { signal }),
  /** Subidas terminadas del usuario, de la más reciente a la más antigua. */
  uploadHistory: (params: { cursor?: string | null; limit?: number } = {}, signal?: AbortSignal) =>
    request<UploadHistoryPage>("GET", `/me/upload-history${query({ ...params })}`, { signal }),
  clearUploadHistory: () => request<void>("DELETE", "/me/upload-history"),
};
