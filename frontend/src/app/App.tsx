import { QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router";
import { UploadsProvider } from "@/features/transfers/UploadsProvider";
import { AppRoutes } from "./AppRoutes";
import { createQueryClient } from "./queryClient";

const queryClient = createQueryClient();

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      {/* Las subidas viven por encima del router: navegar no las interrumpe (ADR 0004). */}
      <UploadsProvider>
        <BrowserRouter>
          <AppRoutes />
        </BrowserRouter>
      </UploadsProvider>
    </QueryClientProvider>
  );
}
