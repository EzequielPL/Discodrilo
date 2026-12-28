import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { Disk, FolderListing, FolderStatus } from "@/types/api";
import { adminMe, apiError, mockApi, renderApp, type MockReply } from "../../../tests/utils";

const disk = (mount: string, extra: Partial<Disk> = {}): Disk => ({
  mount,
  kind: "disk",
  disk: null,
  shared: false,
  folders: 0,
  read_only: false,
  total_bytes: null,
  used_bytes: null,
  free_bytes: null,
  low_space: false,
  ...extra,
});

function listing(
  path: string,
  folders: [string, FolderStatus?][],
  extra: Partial<FolderListing> = {},
): MockReply {
  const body: FolderListing = {
    mount: "Disco E",
    path,
    status: "available",
    truncated: false,
    folders: folders.map(([name, status = "available"]) => ({
      name,
      path: path ? `${path}/${name}` : name,
      status,
    })),
    ...extra,
  };
  return { body };
}

const ROOT = listing("", [
  ["Copias", "unreadable"],
  ["Familia"],
  ["Trabajo"],
  ["Vídeos", "added"],
]);
const TREE: Record<string, MockReply> = {
  "": ROOT,
  Familia: listing("Familia", [["Fotos"]]),
  "Familia/Fotos": listing("Familia/Fotos", []),
  Trabajo: listing("Trabajo", [["Documentos", "added"]]),
  Vídeos: listing("Vídeos", [["Cortos"]], { status: "added" }),
  "Vídeos/Cortos": listing("Vídeos/Cortos", []),
};

/** Abre «Añadir carpeta» en Ajustes. */
async function openPicker(routes: Parameters<typeof mockApi>[0] = {}) {
  const api = mockApi({
    "GET /me": { body: adminMe },
    "GET /shares": { body: { shares: [] } },
    "GET /admin/shares": { body: { shares: [] } },
    "GET /admin/updates": apiError(503, "UPDATE_CHECK_FAILED", "Sin datos."),
    "GET /admin/disks": { body: { disks: [disk("Disco E", { folders: 2 })] } },
    "GET /admin/folders": (_, url) => TREE[url.searchParams.get("path") ?? ""]!,
    ...routes,
  });
  renderApp("/admin/ajustes");
  const opener = await screen.findByRole("button", { name: "Añadir carpeta" });
  opener.focus();
  fireEvent.click(opener);
  const dialog = screen.getByRole("dialog", { name: "Añadir carpeta" });
  const click = async (name: string | RegExp) =>
    fireEvent.click(await within(dialog).findByRole("button", { name }));
  const add = (name: string) => within(dialog).getByRole("button", { name: `Añadir «${name}»` });
  const crumb = () =>
    within(within(dialog).getByRole("navigation", { name: "Ruta de la carpeta" }))
      .getAllByRole("button")
      .find((button) => button.getAttribute("aria-current") === "location")!;
  return { ...api, opener, dialog, click, add, crumb };
}

describe("elegir carpeta", () => {
  test("los discos dicen su estado, y el que ya está entero también se abre", async () => {
    const { dialog } = await openPicker({
      "GET /admin/disks": {
        body: {
          disks: [
            disk("Disco E", { folders: 2 }),
            disk("Fotos", { shared: true, folders: 1 }),
            disk("NAS", { read_only: true }),
            disk("peliculas", { kind: "folder", disk: "Disco E" }),
          ],
        },
      },
    });
    const list = await within(dialog).findByRole("list", { name: "Discos" });
    const [e, fotos, nas, peliculas] = within(list).getAllByRole("button");
    expect(e).toHaveTextContent("Contiene carpetas añadidas");
    expect(e).toBeEnabled();
    expect(fotos).toHaveTextContent("Ya añadido");
    expect(fotos).not.toHaveTextContent("Contiene");
    expect(fotos).toBeEnabled();
    expect(nas).toHaveTextContent("Solo lectura");
    expect(nas).toBeEnabled();
    expect(nas!.querySelector("[data-icon='disk']")).toBeInTheDocument();
    // Una carpeta montada aparte no se hace pasar por un disco.
    expect(peliculas).toHaveTextContent("En Disco E");
    expect(peliculas!.querySelector("[data-icon='folder']")).toBeInTheDocument();
    const add = within(dialog).getByRole("button", { name: "Añadir" });
    expect(add).toBeDisabled();
    expect(add).toHaveAccessibleDescription(/Abre un disco para añadirlo entero/);
  });

  test("cada carpeta dice por qué no se puede, y el foco sigue a la abierta", async () => {
    const { dialog, click, add, crumb } = await openPicker();
    await click(/^Disco E/);
    expect(crumb()).toHaveTextContent("Disco E");
    expect(crumb()).toHaveFocus();
    const list = await within(dialog).findByRole("list", { name: "Carpetas" });
    const copias = within(list).getByRole("button", { name: /Copias/ });
    expect(copias).toBeDisabled();
    expect(copias).toHaveTextContent("Sin permiso de lectura");
    expect(within(list).getByRole("button", { name: /Vídeos/ })).toHaveTextContent("Ya añadida");
    // Con carpetas añadidas dentro, el disco se puede añadir entero.
    expect(add("Disco E")).toBeEnabled();
    // La ya añadida se abre para elegir algo de dentro, pero no se añade otra vez.
    await click(/^Vídeos/);
    expect(
      await within(dialog).findByText(
        "«Vídeos» ya está añadida. Puedes añadir aparte una de sus carpetas.",
      ),
    ).toBeInTheDocument();
    expect(add("Vídeos")).toBeDisabled();
    expect(crumb()).toHaveFocus();
    await click("Cortos");
    expect(await within(dialog).findByText("«Disco E › Vídeos › Cortos»")).toBeInTheDocument();
    expect(add("Cortos")).toBeEnabled();

    // Por las migas se vuelve, y se avanza hasta una sin subcarpetas.
    await click("Disco E");
    await click("Familia");
    await click("Fotos");
    expect(await within(dialog).findByText("No hay subcarpetas aquí.")).toBeInTheDocument();
    expect(await within(dialog).findByText("«Disco E › Familia › Fotos»")).toBeInTheDocument();
    expect(add("Fotos")).toBeEnabled();
  });

  test("añade la carpeta abierta, avisa y devuelve el foco", async () => {
    const { dialog, calls, opener, click, add } = await openPicker({
      "POST /admin/shares": { status: 201, body: { id: "s9", name: "Familia" } },
    });
    await click(/^Disco E/);
    await click("Familia");
    await waitFor(() => expect(add("Familia")).toBeEnabled());
    fireEvent.click(add("Familia"));
    await waitFor(() =>
      expect(screen.getByTestId("toasts-polite")).toHaveTextContent(
        "Se añadió «Familia». Da acceso desde «Usuarios».",
      ),
    );
    const post = calls.find((call) => call.method === "POST");
    expect(post?.body).toEqual({ mount: "Disco E", path: "Familia" });
    expect(post?.headers["X-CSRF-Token"]).toBe("csrf-ana");
    expect(dialog).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  test("un disco entero lo dice", async () => {
    const { dialog, click, add } = await openPicker({
      "GET /admin/folders": listing("", [["Familia"]]),
    });
    await click(/^Disco E/);
    expect(await within(dialog).findByText("(disco entero)")).toBeInTheDocument();
    expect(add("Disco E")).toBeEnabled();
  });

  test("un disco ya entero se abre, pero no se añade otra vez", async () => {
    const { dialog, click, add } = await openPicker({
      "GET /admin/disks": { body: { disks: [disk("Disco E", { shared: true })] } },
      "GET /admin/folders": listing("", [["Familia"]], { status: "added" }),
    });
    await click(/^Disco E/);
    expect(
      await within(dialog).findByText(
        "«Disco E» ya está añadido entero. Puedes añadir aparte una de sus carpetas.",
      ),
    ).toBeInTheDocument();
    expect(add("Disco E")).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "Familia" })).toBeEnabled();
  });

  test("una carpeta montada aparte no es un disco entero", async () => {
    const { dialog, click, add } = await openPicker({
      "GET /admin/disks": {
        body: { disks: [disk("Disco E", { kind: "folder", disk: "Disco D" })] },
      },
      "GET /admin/folders": listing("", []),
    });
    await click(/^Disco E/);
    await waitFor(() => expect(add("Disco E")).toBeEnabled());
    expect(within(dialog).getByText("«Disco E»")).toBeInTheDocument();
    expect(within(dialog).queryByText("(disco entero)")).toBeNull();
  });

  test("si la carpeta desaparece, lo dice y deja volver", async () => {
    const { dialog, click, add, crumb } = await openPicker({
      "GET /admin/folders": (_, url) =>
        url.searchParams.get("path") === "Familia"
          ? apiError(404, "NOT_FOUND", "Esta carpeta ya no existe.")
          : ROOT,
    });
    await click(/^Disco E/);
    await click("Familia");
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Esta carpeta ya no existe. Elige otra.",
    );
    expect(add("Familia")).toBeDisabled();
    await click("Volver a «Disco E»");
    expect(await within(dialog).findByRole("button", { name: "Familia" })).toBeInTheDocument();
    expect(crumb()).toHaveFocus();
  });

  test("el rechazo del servidor se muestra y se olvida al cambiar de carpeta", async () => {
    const { dialog, click, add } = await openPicker({
      "POST /admin/shares": apiError(
        409,
        "CONFLICT",
        "Esta carpeta ya está añadida como «Fotos».",
      ),
    });
    await click(/^Disco E/);
    await click("Familia");
    await waitFor(() => expect(add("Familia")).toBeEnabled());
    fireEvent.click(add("Familia"));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Esta carpeta ya está añadida como «Fotos».",
    );
    await click("Disco E");
    expect(within(dialog).queryByRole("alert")).toBeNull();
  });

  test("otros errores se pueden reintentar, y la lista cortada se avisa", async () => {
    const { dialog, click } = await openPicker({
      "GET /admin/folders": [
        apiError(500, "INTERNAL", "Error interno."),
        listing("", [["Familia"]], { truncated: true }),
      ],
    });
    await click(/^Disco E/);
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Error interno.");
    await click("Reintentar");
    expect(await within(dialog).findByText(/^Hay más carpetas/)).toBeInTheDocument();
  });

  test("sin discos, dice cómo montarlos", async () => {
    const { dialog } = await openPicker({ "GET /admin/disks": { body: { disks: [] } } });
    expect(await within(dialog).findByText(/No hay discos montados/)).toHaveTextContent(
      "Monta alguno en /shares y recrea el contenedor.",
    );
  });
});
