// Tipos del contrato REST /api/v1 usados en la fase 1.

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
