import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { Outlet, useMatch, useNavigate } from "react-router";
import { Brand } from "@/components/ui/Brand";
import { Button } from "@/components/ui/Button";
import { ToastProvider } from "@/components/ui/Toast";
import { useCurrentUser } from "@/features/auth/session";
import { UploadsPanel } from "@/features/transfers/UploadsPanel";
import { useUploads } from "@/features/transfers/UploadsProvider";
import { api } from "@/lib/api";
import { HeaderSlotContext } from "./headerSlot";
import { Sidebar } from "./Sidebar";

export function AppShell() {
  const me = useCurrentUser();
  const navigate = useNavigate();
  const uploads = useUploads();
  // El explorador (tabla de cuatro columnas) y el Inicio (mosaico de carpetas,
  // ADR 0027 §51) aprovechan el ancho; el resto de páginas (formularios, listas)
  // conserva una medida de lectura cómoda.
  const explorer = useMatch("/s/:shareId/*") !== null;
  const home = useMatch({ path: "/", end: true }) !== null;
  const wide = explorer || home;
  // Hueco de la barra superior para el buscador del explorador (ADR 0027 §46).
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);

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
      <HeaderSlotContext.Provider value={headerSlot}>
        <div className="flex min-h-dvh flex-col bg-bg text-fg">
          <a
            href="#contenido"
            className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-10 focus:rounded-sm focus:bg-surface focus:px-3 focus:py-2"
          >
            Saltar al contenido
          </a>
          <header className="flex h-header shrink-0 items-center justify-between gap-3 border-b border-line bg-surface px-4">
            <Brand />
            <div ref={setHeaderSlot} className="flex min-w-0 flex-1 justify-center empty:hidden" />
            <div className="flex shrink-0 items-center gap-3">
              <span className="hidden text-sm text-muted lg:inline">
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
            {/* En columna para que el explorador pueda ocupar el alto que queda
                (la carpeta vacía de escritorio llega al pie de la ventana, §44). */}
            <main id="contenido" tabIndex={-1} className="flex min-w-0 flex-1 flex-col p-4 sm:p-6">
              <div
                className={`mx-auto w-full ${wide ? "flex max-w-7xl flex-1 flex-col" : "max-w-4xl"}`}
              >
                <Outlet />
              </div>
            </main>
          </div>
          <UploadsPanel />
        </div>
      </HeaderSlotContext.Provider>
    </ToastProvider>
  );
}
