import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { AdminShare, Disk } from "@/types/api";
import { adminMe, apiError, mockApi, renderApp } from "../../../tests/utils";

function share(overrides: Partial<AdminShare> & Pick<AdminShare, "id" | "name">): AdminShare {
  return {
    kind: "folder",
    mount: "Disco E",
    path: overrides.name,
    disk: "Disco E",
    contained_in: [],
    available: true,
    read_only: false,
    last_seen_at: "2026-12-25T10:00:00Z",
    ...overrides,
  };
}

const DISK: Disk = {
  mount: "Disco E",
  kind: "disk",
  disk: null,
  shared: false,
  folders: 1,
  read_only: false,
  total_bytes: null,
  used_bytes: null,
  free_bytes: null,
  low_space: false,
};

const VIDEOS = share({ id: "s1", name: "Vídeos" });

function setup(routes: Parameters<typeof mockApi>[0] = {}) {
  const api = mockApi({
    "GET /me": { body: adminMe },
    "GET /shares": { body: { shares: [] } },
    "GET /admin/shares": { body: { shares: [VIDEOS] } },
    "GET /admin/disks": { body: { disks: [DISK] } },
    "GET /admin/updates": apiError(503, "UPDATE_CHECK_FAILED", "Sin datos."),
    "GET /trash": { body: { items: [], next_cursor: null, counts: [] } },
    ...routes,
  });
  return { ...api, ...renderApp("/admin/ajustes") };
}

const section = () => screen.findByRole("region", { name: "Discos y carpetas" });
const row = async (name: string) =>
  (await within(await section()).findByText(name)).closest<HTMLElement>("li")!;
const polite = () => screen.getByTestId("toasts-polite");

describe("Ajustes › Discos y carpetas", () => {
  test("dice dónde está cada carpeta y si es de solo lectura", async () => {
    setup({
      "GET /admin/shares": {
        body: {
          shares: [
            share({ id: "s1", name: "Disco E", kind: "disk", path: "", disk: null, read_only: true }),
            share({ id: "s2", name: "Documentos", path: "Trabajo/Documentos" }),
            share({ id: "s3", name: "peliculas", mount: "peliculas", path: "", disk: "Disco D" }),
            share({ id: "s4", name: "Cine", mount: "peliculas", path: "Cine", disk: "Disco D" }),
            share({ id: "s5", name: "fotos", mount: "fotos", path: "", disk: null }),
          ],
        },
      },
    });
    expect(await row("Disco E")).toHaveTextContent("Disco entero");
    expect(await row("Disco E")).toHaveTextContent("Solo lectura");
    expect(await row("Documentos")).toHaveTextContent("Disco E › Trabajo › Documentos");
    expect(await row("Documentos")).not.toHaveTextContent("Solo lectura");
    // Montadas aparte: carpetas de un disco, no discos.
    expect(await row("peliculas")).toHaveTextContent("En Disco D");
    expect(await row("peliculas")).not.toHaveTextContent("Disco entero");
    expect(await row("Cine")).toHaveTextContent("peliculas › Cine · En Disco D");
    expect(await row("fotos")).toHaveTextContent("Carpeta montada");
    const icon = async (name: string) =>
      (await row(name)).querySelector("[data-icon]")?.getAttribute("data-icon");
    expect(await icon("Disco E")).toBe("disk");
    expect(await icon("peliculas")).toBe("folder");
  });

  test("con un error deja reintentar, y vacía lo dice sin perder «Añadir carpeta»", async () => {
    let broken = true;
    setup({
      "GET /admin/shares": () =>
        broken ? apiError(500, "INTERNAL", "Error interno.") : { body: { shares: [] } },
    });
    const folders = await section();
    expect(await within(folders).findByRole("alert")).toHaveTextContent("Error interno.");
    broken = false;
    fireEvent.click(within(folders).getByRole("button", { name: "Reintentar" }));
    expect(await within(folders).findByText("Todavía no has añadido carpetas.")).toBeInTheDocument();
    expect(within(folders).getByRole("button", { name: "Añadir carpeta" })).toBeEnabled();
  });

  test("distingue la que no está montada de la que no se encuentra, que se puede reintentar", async () => {
    let lost = true;
    const { calls } = setup({
      "GET /admin/shares": () => ({
        body: {
          shares: [
            share({ id: "s1", name: "Fotos", path: "Familia/Fotos", available: !lost }),
            share({ id: "s2", name: "Copias", mount: "USB", available: false }),
          ],
        },
      }),
      "POST /admin/shares": [
        apiError(404, "NOT_FOUND", "Esta carpeta ya no existe."),
        () => {
          lost = false;
          return { status: 201, body: share({ id: "s1", name: "Fotos", path: "Familia/Fotos" }) };
        },
      ],
    });
    expect(await screen.findByText("No montada")).toBeInTheDocument();
    const copias = await row("Copias");
    expect(copias).toHaveTextContent("Su disco no está montado.");
    expect(within(copias).queryByRole("button", { name: /Reintentar/ })).toBeNull();

    const fotos = await row("Fotos");
    expect(fotos).toHaveTextContent("No encontrada");
    fireEvent.click(within(fotos).getByRole("button", { name: /Reintentar/ }));
    expect(await within(fotos).findByRole("alert")).toHaveTextContent("Esta carpeta ya no existe.");
    fireEvent.click(await within(fotos).findByRole("button", { name: /Reintentar/ }));
    await waitFor(() => expect(polite()).toHaveTextContent("«Fotos» vuelve a estar disponible."));
    expect(calls.filter((call) => call.method === "POST").at(-1)?.body).toEqual({
      mount: "Disco E",
      path: "Familia/Fotos",
    });
    await waitFor(() => expect(screen.queryByText("No encontrada")).toBeNull());
    expect(screen.getByRole("button", { name: "Añadir carpeta" })).toHaveFocus();
  });

  test("«Quitar» dice qué se conserva, avisa de la papelera y actualiza Inicio", async () => {
    let removed = false;
    const { calls } = setup({
      "GET /admin/shares": () => ({ body: { shares: removed ? [] : [VIDEOS] } }),
      "GET /trash": {
        body: { items: [], next_cursor: null, counts: [{ share_id: "s1", count: 3 }] },
      },
      "DELETE /admin/shares/s1": () => {
        removed = true;
        return { status: 204 };
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Quitar la carpeta Vídeos" }));
    const dialog = screen.getByRole("dialog", { name: "Quitar «Vídeos»" });
    expect(dialog).toHaveTextContent("Dejará de verse para todos los usuarios.");
    expect(dialog).toHaveTextContent(
      "se conservan los archivos, los permisos y la papelera. Para recuperarla, vuelve a añadirla.",
    );
    expect(dialog).toHaveTextContent("Las subidas en curso a esta carpeta no terminarán.");
    expect(
      await within(dialog).findByText(/Tiene 3 elementos en la papelera: no se podrán restaurar/),
    ).toBeInTheDocument();

    const asked = () => calls.filter((call) => call.path === "/shares").length;
    const before = asked();
    fireEvent.click(within(dialog).getByRole("button", { name: "Quitar carpeta" }));
    await waitFor(() => expect(polite()).toHaveTextContent("Se quitó «Vídeos»."));
    expect(calls.find((call) => call.method === "DELETE")?.headers["X-CSRF-Token"]).toBe("csrf-ana");
    expect(screen.queryByRole("dialog")).toBeNull();
    const folders = await section();
    expect(await within(folders).findByText("Todavía no has añadido carpetas.")).toBeInTheDocument();
    // El botón pulsado ya no está: el foco va a uno que sí.
    expect(screen.getByRole("button", { name: "Añadir carpeta" })).toHaveFocus();
    // Inicio y el menú salen de /shares.
    await waitFor(() => expect(asked()).toBeGreaterThan(before));
  });

  test("al quitar algo compartido dentro de un disco, dice quién lo sigue viendo", async () => {
    setup({
      "GET /admin/shares": {
        body: {
          shares: [
            share({ id: "d1", name: "Disco D", mount: "Disco D", kind: "disk", path: "", disk: null }),
            share({ id: "s1", name: "peliculas", contained_in: ["d1"] }),
          ],
        },
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Quitar la carpeta peliculas" }));
    let dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent(
      "Dejará de salir en Inicio, pero quien tenga acceso a «Disco D» la seguirá viendo ahí dentro.",
    );
    expect(dialog).not.toHaveTextContent("para todos los usuarios");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));

    fireEvent.click(screen.getByRole("button", { name: "Quitar el disco Disco D" }));
    dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Dejará de verse para todos los usuarios.");
    expect(dialog).toHaveTextContent("«peliculas», que está dentro, sigue añadida.");
    expect(dialog).toHaveTextContent("Para recuperarlo, vuelve a añadirlo.");
    expect(within(dialog).getByRole("button", { name: "Quitar disco" })).toBeEnabled();
  });

  test("si quitar falla lo dice; si ya la había quitado otro, vale", async () => {
    setup({
      "DELETE /admin/shares/s1": [
        apiError(500, "INTERNAL", "Error interno."),
        apiError(404, "NOT_FOUND", "No existe."),
      ],
    });
    fireEvent.click(await screen.findByRole("button", { name: "Quitar la carpeta Vídeos" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Quitar carpeta" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Error interno.");
    // Sin nada en la papelera no se avisa de ella.
    expect(within(dialog).queryByText(/en la papelera:/)).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Quitar carpeta" }));
    await waitFor(() => expect(polite()).toHaveTextContent("Se quitó «Vídeos»."));
  });
});
