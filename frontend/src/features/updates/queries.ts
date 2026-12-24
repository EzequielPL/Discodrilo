import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCurrentUser } from "@/features/auth/session";
import { api } from "@/lib/api";
import type { UpdateStatus } from "@/types/api";

export const updatesKey = ["updates"] as const;

const HOUR = 60 * 60_000;
/** Mientras se instala, para saber cuándo vuelve el servidor. */
const INSTALLING = 3_000;

/** Estado de la versión instalada. Solo lo pide el admin. */
export function useUpdates() {
  const me = useCurrentUser();
  return useQuery({
    queryKey: updatesKey,
    queryFn: api.updates,
    enabled: me.role === "admin",
    staleTime: 60_000,
    refetchInterval: (query) =>
      query.state.data?.installer.state === "installing" ? INSTALLING : HOUR,
  });
}

/** Acciones que devuelven el estado nuevo: se guarda sin volver a pedirlo. */
export function useUpdateAction<T = void>(mutationFn: (value: T) => Promise<UpdateStatus>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: (status) => queryClient.setQueryData(updatesKey, status),
  });
}
