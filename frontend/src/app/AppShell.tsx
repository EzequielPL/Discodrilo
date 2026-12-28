import { Outlet, useMatch } from "react-router";
import { Brand } from "@/components/ui/Brand";
import { ToastProvider } from "@/components/ui/Toast";
import { UnsavedChangesProvider } from "@/components/ui/UnsavedChanges";
import { useMobileNavigation } from "@/features/explorer/hooks";
import { SearchButton } from "@/features/search/SearchButton";
import { SearchProvider } from "@/features/search/SearchProvider";
import { UploadsPanel } from "@/features/transfers/UploadsPanel";
import { NotificationsButton } from "@/features/updates/Notifications";
import { UpdatesProvider } from "@/features/updates/UpdatesProvider";
import { Sidebar } from "./Sidebar";
import { UserMenu } from "./UserMenu";

export function AppShell() {
  const mobile = useMobileNavigation();
  // Todas las páginas usan el mismo contenedor (`max-w-7xl`, ADR 0027 §59), para
  // que el contenido no salte al cambiar de página; los formularios limitan su
  // propio ancho de lectura, alineados a la izquierda. El explorador y el Inicio
  // además ocupan el alto restante (la carpeta vacía llega al pie, §44).
  const explorer = useMatch("/s/:shareId/*") !== null;
  const home = useMatch({ path: "/", end: true }) !== null;
  const fill = explorer || home;

  return (
    <ToastProvider>
      <UnsavedChangesProvider>
        <UpdatesProvider>
          <SearchProvider>
            <div className="flex min-h-dvh bg-bg text-fg">
              <a
                href="#contenido"
                className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-40 focus:rounded-sm focus:bg-surface focus:px-3 focus:py-2"
              >
                Saltar al contenido
              </a>
              {/* Escritorio: el menú ocupa todo el alto de la ventana, con la marca arriba
                  (ADR 0027 §87); en móvil es una barra al pie (§114). */}
              {!mobile && <Sidebar />}
              {/* En columna para que el explorador pueda ocupar el alto que queda
                  (la carpeta vacía de escritorio llega al pie de la ventana, §44). */}
              <div className="flex min-w-0 flex-1 flex-col">
                {/* Solo en móvil: en escritorio la marca está en el menú y la lupa, en la
                    línea del título de Inicio y del explorador (§93). */}
                {mobile && (
                  <header className="flex h-header shrink-0 items-center justify-between gap-3 border-b border-line bg-surface px-4">
                    <Brand />
                    <div className="flex items-center gap-1">
                      <SearchButton />
                      <NotificationsButton variant="header" />
                      <UserMenu variant="header" />
                    </div>
                  </header>
                )}
                <main
                  id="contenido"
                  tabIndex={-1}
                  className="flex min-w-0 flex-1 flex-col p-4 sm:p-6"
                >
                  <div className={`mx-auto w-full max-w-7xl ${fill ? "flex flex-1 flex-col" : ""}`}>
                    <Outlet />
                  </div>
                </main>
                {mobile && <Sidebar />}
              </div>
              <UploadsPanel />
            </div>
          </SearchProvider>
        </UpdatesProvider>
      </UnsavedChangesProvider>
    </ToastProvider>
  );
}
