import { useQueries } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { AdminShare, PermissionLevel, UserSummary } from "@/types/api";
import { useAdminShares, userKey } from "./queries";

export interface UserAccess {
  /** Carpetas en las que un usuario tiene ese permiso; null mientras no se sepan. */
  names: (userId: string, level: PermissionLevel) => string[] | null;
  /** Carpetas a las que solo llega el admin; null si falta algún dato. */
  unassigned: AdminShare[] | null;
}

/**
 * A qué carpetas llega cada usuario. El resumen de `/admin/users` solo trae cuántas ve y
 * edita cada uno (contando las ausentes), así que se pide el detalle de los que tienen
 * alguna; los que no tienen ninguna no aportan nada y no se piden.
 */
export function useUserAccess(users: UserSummary[]): UserAccess {
  const shares = useAdminShares();
  const withAccess = users.filter(
    (user) => user.role !== "admin" && user.permissions.view + user.permissions.edit > 0,
  );
  const details = useQueries({
    queries: withAccess.map((user) => ({
      queryKey: userKey(user.id),
      queryFn: () => api.user(user.id),
    })),
  });

  function names(userId: string, level: PermissionLevel): string[] | null {
    const detail = details.find((item) => item.data?.id === userId)?.data;
    if (!detail || !shares.data) return null;
    const ids = new Set(
      detail.permissions.filter((item) => item.level === level).map((item) => item.share_id),
    );
    return shares.data.shares.filter((share) => ids.has(share.id)).map((share) => share.name);
  }

  /**
   * Carpetas presentes a las que ningún usuario que no es admin tiene acceso (ADR 0027
   * §52). Quien ve lo que la contiene también entra en ella (ADR 0034 §12). Si falta algún
   * dato, o si alguno falla, no se avisa a medias.
   */
  function unassigned(): AdminShare[] | null {
    if (!shares.data || details.some((detail) => !detail.isSuccess)) return null;
    const covered = new Set(
      details.flatMap((detail) =>
        (detail.data?.permissions ?? [])
          .filter((permission) => permission.level !== "none")
          .map((permission) => permission.share_id),
      ),
    );
    return shares.data.shares.filter(
      (share) => share.available && ![share.id, ...share.contained_in].some((id) => covered.has(id)),
    );
  }

  return { names, unassigned: unassigned() };
}
