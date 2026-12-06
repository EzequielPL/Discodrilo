import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Role } from "@/types/api";

export const usersKey = ["admin", "users"] as const;
export const userKey = (id: string) => ["admin", "users", id] as const;
export const adminSharesKey = ["admin", "shares"] as const;

export function useAdminShares() {
  return useQuery({ queryKey: adminSharesKey, queryFn: api.adminShares });
}

export const ROLE_LABELS: Record<Role, string> = {
  admin: "Administrador",
  user: "Usuario",
};
