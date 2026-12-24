import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { meKey } from "@/features/auth/session";
import { ApiError, NetworkError } from "@/lib/api";

/**
 * Un 401 en cualquier petición significa que la sesión ya no vale: se vuelve a pedir
 * /me y RequireAuth redirige al login con el aviso de sesión caducada.
 */
export function createQueryClient({ retry = true }: { retry?: boolean } = {}) {
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({
      onError: (error, query) => {
        if (query.queryKey[0] !== meKey[0] || query.queryKey.length > 1) onAuthError(error);
      },
    }),
    mutationCache: new MutationCache({ onError: (error) => onAuthError(error) }),
    defaultOptions: {
      queries: {
        // Los errores de dominio no se reintentan; los de red, una vez.
        retry: (count, error) => retry && error instanceof NetworkError && count < 1,
        refetchOnWindowFocus: true,
        // El servidor suele estar en la red local: `navigator.onLine` no dice si se
        // llega a él. Se pide siempre y, si falla, se muestra el error de red (con
        // el modo por defecto la consulta quedaba en pausa, «Cargando…» sin fin).
        networkMode: "always",
        refetchOnReconnect: true,
      },
      mutations: { networkMode: "always" },
    },
  });

  function onAuthError(error: unknown) {
    if (error instanceof ApiError && error.status === 401 && client.getQueryData(meKey)) {
      void client.invalidateQueries({ queryKey: meKey, exact: true });
    }
  }

  return client;
}
