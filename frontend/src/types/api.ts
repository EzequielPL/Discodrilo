// Tipos del contrato REST /api/v1 usados en las fases 1 a 4.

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

/** Un disco entero o una carpeta, aunque esté montada aparte (ADR 0034 §11). */
export type ShareKind = "disk" | "folder";

/** Carpeta añadida (RF-13), aunque ahora no esté disponible. */
export interface AdminShare {
  id: string;
  name: string;
  kind: ShareKind;
  /** Montaje de `/shares` del que sale. */
  mount: string;
  /** Ruta dentro del montaje ("" = el montaje entero, que puede no ser un disco). */
  path: string;
  /** Montaje del disco en el que está; null si es un disco o no se sabe. */
  disk: string | null;
  /** Ids de las que la contienen, de fuera adentro: quien las ve, la ve también. */
  contained_in: string[];
  available: boolean;
  read_only: boolean;
  last_seen_at: string;
}

/** Montaje de `/shares` («Discos»). Las cifras son null si no se conocen. */
export interface Disk {
  mount: string;
  kind: ShareKind;
  /** Montaje del disco en el que está; null si es un disco o no se sabe. */
  disk: string | null;
  read_only: boolean;
  /** Se comparte entero. */
  shared: boolean;
  /** Cuántas carpetas suyas se comparten. */
  folders: number;
  total_bytes: number | null;
  used_bytes: number | null;
  free_bytes: number | null;
  /** Queda poco: lo decide el servidor (ADR 0027 §104). */
  low_space: boolean;
}

export type FolderStatus = "available" | "added" | "unreadable";

/** Una carpeta de un disco y sus subcarpetas, para elegir qué se añade. */
export interface FolderListing {
  mount: string;
  path: string;
  status: FolderStatus;
  /** Hay más subcarpetas de las que se devuelven. */
  truncated: boolean;
  folders: { name: string; path: string; status: FolderStatus }[];
}

export interface Share {
  id: string;
  name: string;
  kind: ShareKind;
  access: "view" | "edit";
  read_only: boolean;
  free_bytes: number | null;
  /** Tamaño del disco; null en una carpeta o si no se conoce. */
  total_bytes: number | null;
  /** Queda poco en su disco: lo decide el servidor, que no da el tamaño de una carpeta. */
  low_space: boolean;
  /** Nombre del disco en el que está; null si es un disco o no se sabe. */
  disk: string | null;
  /** La más amplia de las visibles que la contiene, y dónde está en ella. */
  inside: { share_id: string; path: string } | null;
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
  /** Cuántas son carpetas en total: van siempre las primeras. */
  folders: number;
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
  share_id: string;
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

/** Papelera de todas las carpetas, con cuántos elementos hay en cada una. */
export interface AllTrashPage extends TrashPage {
  /** Solo las que tienen alguno. */
  counts: { share_id: string; count: number }[];
}

export interface RestoreResult {
  path: string;
  renamed: boolean;
}

export interface EmptyTrashResult {
  purged: number;
  failed: number;
}

// Subida reanudable (RF-5, ADR 0026).

/** Qué hacer si el destino existe al publicar: fallar, reemplazar o renombrar. */
export type UploadPolicy = "fail" | "replace" | "rename";

export type UploadState = "receiving" | "committing" | "conflict" | "completed";

export type UploadConflict = "exists" | "is_directory" | "parent_occupied" | "name_too_long";

/** `GET /uploads/{id}`: estado de una subida tus. */
export interface UploadInfo {
  id: string;
  share_id: string;
  path: string;
  length: number;
  offset: number;
  state: UploadState;
  policy: UploadPolicy;
  final_path: string | null;
  conflict: UploadConflict | null;
}

/** `GET /me/uploads`: subida propia sin terminar, desde cualquier navegador. */
export interface UnfinishedUpload extends UploadInfo {
  /** Se está enviando ahora; si no, está parada. */
  active: boolean;
  /** Cuándo se borra si no hay más actividad. */
  expires_at: string;
}

export interface UploadPlanFile {
  /** Ruta relativa al share, sin `/` inicial. */
  path: string;
  size: number;
}

export type UploadPlanStatus = "ok" | "exists" | "blocked" | "excluded" | "invalid" | "in_progress";

/** El archivo que ya ocupa el destino de una subida. */
export interface ExistingFile {
  size: number;
  modified: string | null;
}

/** `POST /shares/{id}/upload-plan`: resultado por archivo, en el mismo orden. */
export interface UploadPlan {
  /** `existing`: solo con `exists`. */
  files: { path: string; status: UploadPlanStatus; existing: ExistingFile | null }[];
  total_size: number;
  free_space: number | null;
}

/** Cómo terminó una subida: publicada, cancelada por el usuario o borrada sin terminar. */
export type UploadResult = "completed" | "cancelled" | "abandoned";

export interface UploadHistoryEntry {
  id: string;
  share_id: string;
  /** Ruta con la que se publicó, o la pedida si no llegó a publicarse. */
  path: string;
  length: number;
  result: UploadResult;
  finished_at: string;
}

export interface UploadHistoryPage {
  entries: UploadHistoryEntry[];
  next_cursor: string | null;
}

export interface UpdateStatus {
  current_version: string;
  /** Consulta diaria y aviso activados. */
  enabled: boolean;
  checked_at: string | null;
  latest: { version: string; published_at: string; url: string } | null;
  update_available: boolean;
}
