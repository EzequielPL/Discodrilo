import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext } from "react";
import { api, setCsrfToken } from "@/lib/api";
import type { Me } from "@/types/api";

export const meKey = ["me"] as const;

/** Sesión actual (GET /me). Guarda el token CSRF en el cliente API al cargarse. */
export function useMe() {
  return useQuery({ queryKey: meKey, queryFn: api.me, staleTime: 60_000 });
}

/** Lo rellena RequireAuth: siempre definido dentro de las rutas protegidas. */
export const CurrentUserContext = createContext<Me | null>(null);

export function useCurrentUser(): Me {
  const me = useContext(CurrentUserContext);
  if (!me) throw new Error("useCurrentUser fuera de RequireAuth");
  return me;
}

/** Inicia una sesión nueva en la caché: descarta datos de la sesión anterior. */
export function useStartSession() {
  const queryClient = useQueryClient();
  return useCallback(
    (me: Me) => {
      queryClient.clear();
      setCsrfToken(me.csrf_token);
      queryClient.setQueryData(meKey, me);
    },
    [queryClient],
  );
}

/** Olvida la sesión anterior (datos en caché y token CSRF). */
export function useEndSession() {
  const queryClient = useQueryClient();
  return useCallback(() => {
    queryClient.clear();
    setCsrfToken(null);
  }, [queryClient]);
}
