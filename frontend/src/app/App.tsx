import { QueryClientProvider } from "@tanstack/react-query";
import { useEffect } from "react";
import { createBrowserRouter, RouterProvider } from "react-router";
import { CrashPage } from "@/features/errors/CrashPage";
import { blockStrayFileDrops } from "@/features/transfers/fileDrop";
import { UploadsProvider } from "@/features/transfers/UploadsProvider";
import { blockNativeContextMenu } from "@/lib/nativeContextMenu";
import { AppRoutes } from "./AppRoutes";
import { createQueryClient } from "./queryClient";

const queryClient = createQueryClient();
// Router de datos, aunque no se usen sus cargas: es el que deja avisar al salir de una
// página con cambios sin guardar (`useBlocker`, ADR 0027 §112), también con «Atrás».
const router = createBrowserRouter([
  { path: "*", element: <AppRoutes />, errorElement: <CrashPage /> },
]);

export function App() {
  // Soltar archivos donde no se puede subir no debe abrirlos en el navegador (§52).
  useEffect(() => blockStrayFileDrops(), []);
  // Fuera de los menús propios y de los campos de texto, el clic derecho no hace nada (§94).
  useEffect(() => blockNativeContextMenu(), []);
  return (
    <QueryClientProvider client={queryClient}>
      {/* Las subidas viven por encima del router: navegar no las interrumpe (ADR 0004). */}
      <UploadsProvider>
        <RouterProvider router={router} />
      </UploadsProvider>
    </QueryClientProvider>
  );
}
