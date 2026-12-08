// Tipos del contrato REST /api/v1 usados en las fases 1, 2 y 3.

export type Role = "admin" | "user";
export type PermissionLevel = "none" | "view" | "edit";

export interface ApiErrorBody {
  error: { code: string; message: string; request_id: string };
}

export interface SetupStatus {
  setup_required: boolean;
}

export interface Me {
  id: string;
  username: string;
  role: Role;
  csrf_token: string;
  session_expires_at: string;
}

export interface Credentials {
  username: string;
  password: string;
}

export interface McpToken {
  id: string;
  name: string;
  created_at: string;
  last_used_at: string | null;
}

export interface CreatedMcpToken extends McpToken {
  token: string;
}

export interface SharePermission {
  share_id: string;
  level: PermissionLevel;
}

export interface UserSummary {
  id: string;
  username: string;
  role: Role;
  created_at: string;
  permissions: { view: number; edit: number };
}

export interface UserDetail {
  id: string;
  username: string;
  role: Role;
  created_at: string;
  updated_at: string;
  permissions: SharePermission[];
}

export interface NewUser {
  username: string;
  password: string;
  role: Role;
  permissions: SharePermission[];
}

export interface AdminShare {
  id: string;
  name: string;
  available: boolean;
  read_only: boolean;
  last_seen_at: string;
}

export interface Share {
  id: string;
  name: string;
  access: "view" | "edit";
  read_only: boolean;
  free_bytes: number | null;
}

export type EntryKind = "file" | "dir" | "other";

/** Elemento de una carpeta compartida. `path` es relativo a la raíz del share. */
export interface Entry {
  name: string;
  path: string;
  kind: EntryKind;
  size: number | null;
  modified: string | null;
  mime: string | null;
  symlink: boolean;
  /** Symlink externo, roto u oculto: se lista pero no se puede abrir (ADR 0024). */
  disabled: boolean;
}

export type SortKey = "name" | "size" | "modified" | "kind";
export type SortOrder = "asc" | "desc";

export interface EntryPage {
  path: string;
  entries: Entry[];
  next_cursor: string | null;
  total: number;
}

export interface SearchResult {
  query: string;
  results: Entry[];
  truncated: boolean;
  limit_reason: "count" | "timeout" | null;
}

export interface ArchiveTicket {
  archive_id: string;
  expires_at: string;
  name: string;
}

// Gestión y papelera (fase 3, ADR 0025). Las operaciones múltiples devuelven
// un resultado por elemento, sin atomicidad entre ellos (ADR 0011).

/** Error de un elemento dentro de una operación múltiple. */
export interface ItemError {
  code: string;
  message: string;
}

export interface MoveItemResult {
  path: string;
  ok: boolean;
  new_path: string | null;
  error: ItemError | null;
}

export interface TrashItemResult {
  path: string;
  ok: boolean;
  entry_id: string | null;
  error: ItemError | null;
}

export interface BatchResult<T> {
  results: T[];
}

export interface TrashEntry {
  id: string;
  name: string;
  original_path: string;
  kind: "file" | "dir" | "symlink";
  /** Nombre del usuario que lo borró (etiqueta guardada en ese momento). */
  deleted_by: string;
  deleted_at: string;
  purge_after: string;
  days_left: number;
}

export interface TrashPage {
  entries: TrashEntry[];
  next_cursor: string | null;
}

export interface RestoreResult {
  path: string;
  renamed: boolean;
}

export interface EmptyTrashResult {
  purged: number;
  failed: number;
}
