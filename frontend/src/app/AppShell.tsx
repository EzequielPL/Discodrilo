import { useMutation } from "@tanstack/react-query";
import { Outlet, useMatch, useNavigate } from "react-router";
import { Brand } from "@/components/ui/Brand";
import { Button } from "@/components/ui/Button";
import { ToastProvider } from "@/components/ui/Toast";
import { useCurrentUser } from "@/features/auth/session";
import { UploadsPanel } from "@/features/transfers/UploadsPanel";
import { useUploads } from "@/features/transfers/UploadsProvider";
import { api } from "@/lib/api";
import { Sidebar } from "./Sidebar";

export function AppShell() {
  const me = useCurrentUser();
  const navigate = useNavigate();
  const uploads = useUploads();
  // El explorador (tabla de cuatro columnas) aprovecha el ancho; el resto de
  // páginas (formularios, tarjetas) conserva una medida de lectura cómoda.
  const wide = useMatch("/s/:shareId/*") !== null;

  const logout = useMutation({
    mutationFn: api.logout,
    // Aunque falle (sesión ya caducada…), se va al login, que descarta el estado local.
    // Las subidas en curso se detienen: sin sesión no pueden continuar.
    onSettled: () => {
      uploads.reset();
      navigate("/login", { replace: true });
    },
  });

  return (
    <ToastProvider>
      <div className="flex min-h-dvh flex-col bg-bg text-fg">
        <a
          href="#contenido"
          className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-10 focus:rounded-sm focus:bg-surface focus:px-3 focus:py-2"
        >
          Saltar al contenido
        </a>
        <header className="flex h-header shrink-0 items-center justify-between gap-3 border-b border-line bg-surface px-4">
          <Brand />
          <div className="flex items-center gap-3">
            <span className="hidden text-sm text-muted sm:inline">
              {me.username}
              {me.role === "admin" && " · Administrador"}
            </span>
            <Button
              variant="secondary"
              onClick={() => logout.mutate()}
              pending={logout.isPending}
              pendingLabel="Saliendo…"
            >
              Cerrar sesión
            </Button>
          </div>
        </header>
        <div className="flex flex-1 flex-col md:flex-row">
          <Sidebar />
          <main id="contenido" tabIndex={-1} className="min-w-0 flex-1 p-4 sm:p-6">
            <div className={`mx-auto ${wide ? "max-w-7xl" : "max-w-4xl"}`}>
              <Outlet />
            </div>
          </main>
        </div>
        <UploadsPanel />
      </div>
    </ToastProvider>
  );
}
