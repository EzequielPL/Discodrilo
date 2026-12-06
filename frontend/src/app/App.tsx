import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Route, Routes } from "react-router";

const queryClient = new QueryClient();

// Las rutas de cada pantalla (REQUIREMENTS §7) se añaden desde src/features/.
export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route path="*" element={<Placeholder />} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  );
}

function Placeholder() {
  return (
    <main className="grid min-h-dvh place-items-center bg-bg p-4 text-fg">
      <div className="flex items-center gap-3">
        <img src="/logo.svg" alt="" className="size-10" />
        <h1 className="text-2xl font-bold">discodrilo</h1>
      </div>
    </main>
  );
}
