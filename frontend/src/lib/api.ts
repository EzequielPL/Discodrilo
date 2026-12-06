import type {
  AdminShare,
  ApiErrorBody,
  CreatedMcpToken,
  Credentials,
  McpToken,
  Me,
  NewUser,
  Role,
  SetupStatus,
  Share,
  SharePermission,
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

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

interface RequestOptions {
  body?: unknown;
  /** Setup y login aún no tienen sesión: basta un valor no vacío. */
  bootstrap?: boolean;
}

export async function request<T>(
  method: Method,
  path: string,
  { body, bootstrap = false }: RequestOptions = {},
): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (method !== "GET") headers["X-CSRF-Token"] = bootstrap ? "1" : (csrfToken ?? "");

  let response: Response;
  try {
    response = await fetch(BASE + path, {
      method,
      headers,
      credentials: "same-origin",
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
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

  shares: () => request<{ shares: Share[] }>("GET", "/shares"),
};
