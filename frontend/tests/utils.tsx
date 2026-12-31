import { QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router";
import { AppRoutes } from "@/app/AppRoutes";
import { createQueryClient } from "@/app/queryClient";
import { UploadsProvider } from "@/features/transfers/UploadsProvider";
import type { Me } from "@/types/api";

export interface MockReply {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
  /** Cuerpo tal cual (bytes o texto), en lugar de `body` en JSON. */
  raw?: Uint8Array | string;
}

type Handler = MockReply | ((init: RequestInit, url: URL) => MockReply);

export interface RecordedCall {
  method: string;
  path: string;
  /** Parámetros de la query string. */
  params: Record<string, string>;
  headers: Record<string, string>;
  body: unknown;
}

/**
 * Sustituye fetch. Las claves son "MÉTODO /ruta" relativas a /api/v1.
 * Un array de respuestas se consume en orden (la última se repite).
 */
export function mockApi(routes: Record<string, Handler | Handler[]>) {
  const calls: RecordedCall[] = [];
  const counters = new Map<string, number>();

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input), "http://localhost");
    const method = init.method ?? "GET";
    const path = url.pathname.replace(/^\/api\/v1/, "");
    const key = `${method} ${path}`;
    calls.push({
      method,
      path,
      params: Object.fromEntries(url.searchParams),
      headers: { ...(init.headers as Record<string, string>) },
      body: typeof init.body === "string" ? JSON.parse(init.body) : undefined,
    });

    const entry = routes[key];
    let handler: Handler | undefined;
    // Las descargas directas se comprueban antes con HEAD: salvo que se diga, están.
    if (!entry && method === "HEAD" && path.endsWith("/download")) return new Response(null);
    if (Array.isArray(entry)) {
      const index = counters.get(key) ?? 0;
      counters.set(key, index + 1);
      handler = entry[Math.min(index, entry.length - 1)];
    } else {
      handler = entry;
    }
    const reply: MockReply = !handler
      ? apiError(404, "NOT_FOUND", `Sin simulación para ${key}`)
      : typeof handler === "function"
        ? handler(init, url)
        : handler;

    const status = reply.status ?? 200;
    const hasBody = reply.body !== undefined && status !== 204;
    const payload = reply.raw ?? (hasBody ? JSON.stringify(reply.body) : null);
    return new Response(payload, {
      status,
      headers: { "Content-Type": "application/json", ...reply.headers },
    });
  });

  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, calls };
}

export function apiError(status: number, code: string, message: string): MockReply {
  return { status, body: { error: { code, message, request_id: "req-test" } } };
}

export const adminMe: Me = {
  id: "u1",
  username: "ana",
  role: "admin",
  csrf_token: "csrf-ana",
  session_expires_at: "2027-01-05T00:00:00Z",
};

export const userMe: Me = { ...adminMe, id: "u2", username: "luis", role: "user", csrf_token: "csrf-luis" };

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname + location.search}</output>;
}

/** Renderiza la app completa en `route` con un QueryClient limpio y sin reintentos. */
export function renderApp(route: string) {
  const client = createQueryClient({ retry: false });
  const router = createMemoryRouter(
    [
      {
        path: "*",
        element: (
          <>
            <AppRoutes />
            <LocationProbe />
          </>
        ),
      },
    ],
    { initialEntries: [route] },
  );
  const result = render(
    <QueryClientProvider client={client}>
      <UploadsProvider>
        <RouterProvider router={router} />
      </UploadsProvider>
    </QueryClientProvider>,
  );
  return { ...result, client, router };
}
