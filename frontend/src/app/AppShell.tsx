import { useMutation } from "@tanstack/react-query";
import { LogOut } from "lucide-react";
import { useState, type CSSProperties } from "react";
import { Outlet, useMatch, useNavigate } from "react-router";
import { Brand } from "@/components/ui/Brand";
import { Button } from "@/components/ui/Button";
import { ToastProvider } from "@/components/ui/Toast";
import { useCurrentUser } from "@/features/auth/session";
import { useMobileNavigation } from "@/features/explorer/hooks";
import { UploadsPanel } from "@/features/transfers/UploadsPanel";
import { useUploads } from "@/features/transfers/UploadsProvider";
import { api } from "@/lib/api";
import { HeaderSlotContext } from "./headerSlot";
import { Sidebar } from "./Sidebar";

export function AppShell() {
  const me = useCurrentUser();
  const navigate = useNavigate();
  const uploads = useUploads();
  const mobile = useMobileNavigation();
  // Todas las páginas usan el mismo contenedor (`max-w-7xl`, ADR 0027 §59), para
  // que el contenido no salte al cambiar de página; los formularios limitan su
  // propio ancho de lectura, alineados a la izquierda. El explorador y el Inicio
  // además ocupan el alto restante (la carpeta vacía llega al pie, §44).
  const explorer = useMatch("/s/:shareId/*") !== null;
  const home = useMatch({ path: "/", end: true }) !== null;
  const fill = explorer || home;
  // Hueco de la barra superior para el buscador del explorador (ADR 0027 §46).
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);

  const logout = useMutation({
    // Las subidas sin terminar se cancelan antes, mientras hay sesión para hacerlo.
    mutationFn: async () => {
      await uploads.cancelAll();
      await api.logout();
    },
    // Aunque falle (sesión ya caducada…), se va al login, que descarta el estado local.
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
              {mobile ? (
                // Móvil: botón de icono de 44 × 44 px (ADR 0027 §64); en escritorio, con texto.
                <Button
                  variant="secondary"
                  onClick={() => logout.mutate()}
                  disabled={logout.isPending}
                  aria-busy={logout.isPending || undefined}
                  aria-label={logout.isPending ? "Saliendo…" : "Cerrar sesión"}
                  title="Cerrar sesión"
                  className="size-11 shrink-0 px-0!"
                >
                  <LogOut aria-hidden="true" className="size-5" />
                </Button>
              ) : (
                <Button
                  variant="secondary"
                  onClick={() => logout.mutate()}
                  pending={logout.isPending}
                  pendingLabel="Saliendo…"
                >
                  Cerrar sesión
                </Button>
              )}
            </div>
          </header>
          <div className="flex flex-1 flex-col md:flex-row">
            <Sidebar />
            {/* En columna para que el explorador pueda ocupar el alto que queda
                (la carpeta vacía de escritorio llega al pie de la ventana, §44). */}
            <main
              id="contenido"
              tabIndex={-1}
              className="flex min-w-0 flex-1 flex-col p-4 sm:p-6 sm:pb-[max(1.5rem,calc(var(--upload-panel-space,0px)+0.5rem))]"
              // Lo que tapa el panel de subidas (abajo a la derecha en escritorio,
              // §58) se reserva al final de la página; el explorador lo reserva
              // al final de su propia lista.
              style={explorer ? ({ "--upload-panel-space": "0px" } as CSSProperties) : undefined}
            >
              <div className={`mx-auto w-full max-w-7xl ${fill ? "flex flex-1 flex-col" : ""}`}>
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
