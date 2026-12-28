import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { UploadHistoryEntry } from "@/types/api";
import { SHARES } from "../../../tests/explorer";
import { apiError, mockApi, renderApp, userMe } from "../../../tests/utils";

function entry(extra: Partial<UploadHistoryEntry> = {}): UploadHistoryEntry {
  return {
    id: "h1",
    share_id: "s1",
    path: "Fotos/playa.jpg",
    length: 2048,
    result: "completed",
    finished_at: "2026-12-23T10:00:00Z",
    ...extra,
  };
}

type Routes = Parameters<typeof mockApi>[0];

function setup(routes: Routes) {
  const mock = mockApi({
    "GET /me": { body: userMe },
    "GET /shares": { body: SHARES },
    "GET /me/uploads": { body: { uploads: [] } },
    ...routes,
  });
  renderApp("/transferencias");
  return mock;
}

const list = () => screen.findByRole("list", { name: "Historial de subidas" });

test("historial: nombre, carpeta con enlace, tamaño y resultado de cada subida", async () => {
  setup({
    "GET /me/upload-history": {
      body: {
        entries: [
          entry(),
          entry({ id: "h2", path: "clip.mp4", result: "cancelled" }),
          entry({ id: "h3", path: "a/b.bin", result: "abandoned", share_id: "retirado" }),
        ],
        next_cursor: null,
      },
    },
  });
  expect(await screen.findByRole("heading", { name: "Transferencias", level: 1 })).toBeInTheDocument();
  expect(await screen.findByText("No hay subidas en curso.")).toBeInTheDocument();
  const items = within(await list()).getAllByRole("listitem");
  expect(items).toHaveLength(3);
  const [done, cancelled, abandoned] = items as [HTMLElement, HTMLElement, HTMLElement];
  const share = SHARES.shares.find((item) => item.id === "s1")!;

  expect(within(done).getByText("playa.jpg")).toBeInTheDocument();
  expect(within(done).getByText("2 KB")).toBeInTheDocument();
  expect(within(done).getByText("Completada")).toBeInTheDocument();
  expect(await within(done).findByRole("link", { name: `${share.name}/Fotos` })).toHaveAttribute(
    "href",
    "/s/s1/Fotos",
  );

  expect(within(cancelled).getByText("Cancelada")).toBeInTheDocument();
  expect(within(cancelled).getByRole("link", { name: share.name })).toHaveAttribute("href", "/s/s1/");

  // Sin acceso a la carpeta: ni enlace ni su nombre.
  expect(within(abandoned).getByText("Sin terminar")).toBeInTheDocument();
  expect(within(abandoned).getByText("Carpeta no disponible")).toBeInTheDocument();
  expect(within(abandoned).queryByRole("link")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Cargar más" })).not.toBeInTheDocument();
});

test("«Cargar más» pide la página siguiente con el cursor", async () => {
  const { calls } = setup({
    "GET /me/upload-history": () =>
      calls.filter((call) => call.path.startsWith("/me/upload-history")).length <= 1
        ? { body: { entries: [entry()], next_cursor: "c1" } }
        : { body: { entries: [entry({ id: "h2", path: "vieja.txt" })], next_cursor: null } },
  });
  fireEvent.click(await screen.findByRole("button", { name: "Cargar más" }));
  expect(await screen.findByText("vieja.txt")).toBeInTheDocument();
  expect(screen.getByText("playa.jpg")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Cargar más" })).not.toBeInTheDocument();
});

test("«Borrar historial» pide confirmación y lo vacía", async () => {
  let cleared = false;
  const { calls } = setup({
    "GET /me/upload-history": () => ({
      body: { entries: cleared ? [] : [entry()], next_cursor: null },
    }),
    "DELETE /me/upload-history": () => {
      cleared = true;
      return { status: 204 };
    },
  });
  fireEvent.click(await screen.findByRole("button", { name: "Borrar historial" }));
  const dialog = within(screen.getByRole("dialog", { name: "Borrar historial" }));
  expect(calls.some((call) => call.method === "DELETE")).toBe(false);
  fireEvent.click(dialog.getByRole("button", { name: "Borrar historial" }));
  expect(await screen.findByText("Todavía no hay subidas en el historial")).toBeInTheDocument();
  expect(calls.find((call) => call.method === "DELETE")?.headers).toMatchObject({
    "X-CSRF-Token": "csrf-luis",
  });
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(screen.queryByRole("button", { name: "Borrar historial" })).not.toBeInTheDocument();
});

test("si el historial falla, lo dice y deja reintentar", async () => {
  let fails = true;
  setup({
    "GET /me/upload-history": () =>
      fails ? apiError(500, "INTERNAL", "Error interno.") : { body: { entries: [entry()], next_cursor: null } },
  });
  const retry = await screen.findByRole("button", { name: "Reintentar" });
  fails = false;
  fireEvent.click(retry);
  expect(await list()).toBeInTheDocument();
});
