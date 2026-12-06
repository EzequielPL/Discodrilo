import { Navigate, Outlet, useLocation } from "react-router";
import { Loading, QueryError } from "@/components/ui/QueryState";
import { ApiError } from "@/lib/api";
import { CurrentUserContext, useMe } from "./session";

export interface LoginRedirectState {
  expired?: boolean;
}

/**
 * Protege las rutas autenticadas: 401 → /login?next=…, 409 SETUP_REQUIRED → /bienvenida.
 * La autorización real la hace el servidor; esto solo decide qué pantalla mostrar.
 */
export function RequireAuth() {
  const me = useMe();
  const location = useLocation();

  if (me.isError) {
    const error = me.error;
    if (error instanceof ApiError && error.code === "SETUP_REQUIRED") {
      return <Navigate to="/bienvenida" replace />;
    }
    if (error instanceof ApiError && error.status === 401) {
      const next = location.pathname + location.search + location.hash;
      // Si había sesión cargada y ahora falla, la sesión ha caducado.
      const state: LoginRedirectState = { expired: me.data !== undefined };
      return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace state={state} />;
    }
    if (!me.data) {
      return (
        <main className="mx-auto max-w-lg p-4">
          <QueryError error={error} onRetry={() => void me.refetch()} />
        </main>
      );
    }
  }

  if (!me.data) {
    return (
      <main className="mx-auto max-w-lg p-4">
        <Loading />
      </main>
    );
  }
  return (
    <CurrentUserContext value={me.data}>
      <Outlet />
    </CurrentUserContext>
  );
}
