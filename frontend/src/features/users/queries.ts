import { useQuery, useQueryClient } from "@tanstack/react-query";
import { meKey, useCurrentUser } from "@/features/auth/session";
import { api } from "@/lib/api";
import type { Role, UserDetail } from "@/types/api";

export const usersKey = ["admin", "users"] as const;
export const userKey = (id: string) => ["admin", "users", id] as const;
export const adminSharesKey = ["admin", "shares"] as const;

export function useAdminShares() {
  return useQuery({ queryKey: adminSharesKey, queryFn: api.adminShares });
}

/** Tras cambiar un usuario: refresca su ficha, la lista y, si es uno mismo, la sesión. */
export function useRefreshUser(userId: string) {
  const queryClient = useQueryClient();
  const me = useCurrentUser();
  return (updated: UserDetail) => {
    queryClient.setQueryData(userKey(userId), updated);
    void queryClient.invalidateQueries({ queryKey: usersKey, exact: true });
    if (userId === me.id) void queryClient.invalidateQueries({ queryKey: meKey, exact: true });
  };
}

export const ROLE_LABELS: Record<Role, string> = {
  admin: "Administrador",
  user: "Usuario",
};
