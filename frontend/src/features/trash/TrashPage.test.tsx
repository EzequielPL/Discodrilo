import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { TrashEntry } from "@/types/api";
import { toasts } from "../../../tests/explorer";
import { adminMe, apiError, mockApi, renderApp, userMe, type MockReply } from "../../../tests/utils";
import { folderText } from "@/features/explorer/paths";
import { daysLeftText, emptiedText, restoredText } from "./TrashPage";

const SHARES = {
  shares: [
    { id: "s1", name: "peliculas", access: "edit", read_only: false, free_bytes: null },
    { id: "s2", name: "archivos", access: "view", read_only: false, free_bytes: null },
    { id: "s3", name: "copias", access: "edit", read_only: true, free_bytes: null },
    { id: "s4", name: "musica", access: "edit", read_only: false, free_bytes: null },
  ],
};

function trashEntry(id: string, originalPath: string, extra: Partial<TrashEntry> = {}): TrashEntry {
  return {
    id,
    name: originalPath.split("/").at(-1) ?? originalPath,
    original_path: originalPath,
    kind: "file",
    deleted_by: "luis",
    deleted_at: "2026-12-01T10:00:00Z",
    purge_after: "2026-12-31T10:00:00Z",
    days_left: 12,
    ...extra,
  };
}

const ENTRIES = [
  trashEntry("t1", "Documentos/informe.pdf"),
  trashEntry("t2", "Fotos", { kind: "dir", days_left: 0, deleted_by: "ana" }),
  trashEntry("t3", "notas.txt", { days_left: 1 }),
];

function trashPage(entries: TrashEntry[], nextCursor: string | null = null): MockReply {
  return { body: { entries, next_cursor: nextCursor } };
}

function setup(routes: Parameters<typeof mockApi>[0] = {}, me = userMe, route = "/papelera") {
  const mock = mockApi({
    "GET /me": { body: me },
    "GET /shares": { body: SHARES },
    "GET /shares/s1/trash": trashPage(ENTRIES),
    ...routes,
  });
  return { ...mock, ...renderApp(route) };
}

async function item(name: string) {
  const list = await screen.findByRole("list", { name: "Elementos en la papelera" });
  const found = within(list)
    .getAllByRole("listitem")
    .find((li) => within(li).queryByText(name));
  if (!found) throw new Error(`Sin elemento ${name}`);
  return found;
}

test("texto de días restantes", () => {
  expect(daysLeftText(0)).toBe("Se elimina hoy");
  expect(daysLeftText(1)).toBe("Se elimina en 1 día");
  expect(daysLeftText(30)).toBe("Se elimina en 30 días");
});

test("ubicación: carpeta que lo contiene, sin repetir el nombre", () => {
  expect(folderText("peliculas", "notas.txt")).toBe("peliculas");
  expect(folderText("peliculas", "Documentos/plan os/informe.pdf")).toBe(
    "peliculas/Documentos/plan os",
  );
});

test("aviso al restaurar, con el nombre final si se renombró", () => {
  expect(restoredText("notas.txt", "peliculas", { path: "notas.txt", renamed: false })).toBe(
    "Se restauró «notas.txt» en «peliculas».",
  );
  expect(
    restoredText("Fotos", "peliculas", { path: "Viajes/Fotos (restaurado)", renamed: true }),
  ).toBe(
    "Se restauró «Fotos» como «Fotos (restaurado)» en «peliculas/Viajes» (ya existía un elemento con ese nombre).",
  );
});

test("plurales al vaciar la papelera", () => {
  expect(emptiedText({ purged: 1, failed: 0 })).toBe("Papelera vaciada. Se eliminó 1 elemento.");
  expect(emptiedText({ purged: 3, failed: 0 })).toBe("Papelera vaciada. Se eliminaron 3 elementos.");
  expect(emptiedText({ purged: 2, failed: 1 })).toBe(
    "Se eliminaron 2 elementos; 1 elemento no se pudo eliminar.",
  );
  expect(emptiedText({ purged: 0, failed: 2 })).toBe("2 elementos no se pudieron eliminar.");
});

test("la navegación muestra Papelera entre Transferencias y Usuarios", async () => {
  setup({}, adminMe);
  const nav = await screen.findByRole("navigation", { name: "Principal" });
  // Aparece cuando llegan las carpetas y hay alguna con papelera.
  await within(nav).findByRole("link", { name: "Papelera" });
  const folders = within(nav).getByRole("list", { name: "Carpetas" });
  const links = within(nav)
    .getAllByRole("link")
    .filter((link) => !folders.contains(link))
    .map((link) => link.textContent);
  expect(links).toEqual([
    "Inicio",
    "Transferencias",
    "Papelera",
    "Usuarios",
    "Mi cuenta",
  ]);
  expect(within(nav).getByRole("link", { name: "Papelera" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await waitFor(() => expect(document.title).toBe("Papelera — Discodrilo"));
});

test("selector con los shares editables y entradas con ruta, autor y días", async () => {
  const { calls } = setup({ "GET /shares/s4/trash": trashPage([]) });
  const select = await screen.findByLabelText("Carpeta compartida");
  expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual([
    "peliculas",
    "musica",
  ]);

  // Aviso visible de la purga a los 30 días (RF-8).
  expect(screen.getByText(/Puedes restaurar lo que elimines durante 30 días/)).toBeVisible();

  const informe = await item("informe.pdf");
  expect(informe).toHaveTextContent("Ubicación original: peliculas/Documentos");
  expect(informe).not.toHaveTextContent("Documentos/informe.pdf");
  expect(informe).toHaveTextContent("Eliminado por luis");
  expect(informe).toHaveTextContent("Se elimina en 12 días");
  expect(await item("Fotos")).toHaveTextContent("Se elimina hoy");
  expect(await item("Fotos")).toHaveTextContent("Eliminado por ana");
  expect(await item("notas.txt")).toHaveTextContent("Ubicación original: peliculas");
  expect(await item("notas.txt")).toHaveTextContent("Se elimina en 1 día");
  // Iconos en gris, también las carpetas, como en el explorador (ADR 0027 §73).
  expect(informe.querySelector("svg")).toHaveClass("text-muted");
  expect((await item("Fotos")).querySelector("svg")).toHaveClass("text-muted");
  expect(calls.find((c) => c.path === "/shares/s1/trash")?.params).toMatchObject({ limit: "100" });

  // Usuario sin rol admin: ni borrar definitivamente ni vaciar.
  expect(screen.queryByRole("button", { name: /Eliminar definitivamente/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Vaciar papelera" })).not.toBeInTheDocument();

  fireEvent.change(select, { target: { value: "s4" } });
  expect(await screen.findByText("La papelera está vacía")).toBeInTheDocument();
  expect(screen.getByTestId("location")).toHaveTextContent("/papelera?share=s4");
});

test("restaurar muestra la ruta final y avisa si se renombró", async () => {
  const { calls } = setup({
    "POST /shares/s1/trash/t1/restore": { body: { path: "Documentos/informe (restaurado).pdf", renamed: true } },
    "POST /shares/s1/trash/t3/restore": { body: { path: "notas.txt", renamed: false } },
  });
  fireEvent.click(
    within(await item("informe.pdf")).getByRole("button", { name: "Restaurar informe.pdf" }),
  );
  expect(
    await toasts().findByText(
      "Se restauró «informe.pdf» como «informe (restaurado).pdf» en «peliculas/Documentos» (ya existía un elemento con ese nombre).",
    ),
  ).toBeInTheDocument();
  const restore = calls.find((c) => c.path === "/shares/s1/trash/t1/restore");
  expect(restore?.method).toBe("POST");
  expect(restore?.headers["X-CSRF-Token"]).toBe("csrf-luis");

  fireEvent.click(within(await item("notas.txt")).getByRole("button", { name: "Restaurar notas.txt" }));
  expect(await toasts().findByText("Se restauró «notas.txt» en «peliculas».")).toBeInTheDocument();
});

test("un error al restaurar se avisa como error", async () => {
  setup({
    "POST /shares/s1/trash/t1/restore": apiError(507, "INSUFFICIENT_STORAGE", "Disco lleno."),
  });
  fireEvent.click(
    within(await item("informe.pdf")).getByRole("button", { name: "Restaurar informe.pdf" }),
  );
  expect(
    await toasts("assertive").findByText("No se pudo restaurar «informe.pdf»: Disco lleno."),
  ).toBeInTheDocument();
});

test("admin: borrar definitivamente una entrada y vaciar la papelera", async () => {
  const { calls } = setup(
    {
      "DELETE /shares/s1/trash/t2": { status: 204 },
      "DELETE /shares/s1/trash": { body: { purged: 2, failed: 1 } },
    },
    adminMe,
  );
  const fotos = await item("Fotos");
  // Restaurar es la acción visible; el borrado definitivo, un botón de icono.
  expect(within(fotos).getByRole("button", { name: "Restaurar Fotos" })).toHaveTextContent(
    "Restaurar",
  );
  const purge = within(fotos).getByRole("button", { name: "Eliminar definitivamente «Fotos»" });
  expect(purge).toHaveAttribute("title", "Eliminar definitivamente «Fotos»");
  expect(purge).toHaveTextContent("");
  fireEvent.click(purge);
  const confirm = screen.getByRole("dialog", { name: "Eliminar «Fotos» definitivamente" });
  expect(confirm).toHaveTextContent("No se puede deshacer.");
  fireEvent.click(within(confirm).getByRole("button", { name: "Eliminar definitivamente" }));
  expect(await toasts().findByText("«Fotos» se eliminó definitivamente.")).toBeInTheDocument();
  expect(calls.some((c) => c.method === "DELETE" && c.path === "/shares/s1/trash/t2")).toBe(true);

  fireEvent.click(screen.getByRole("button", { name: "Vaciar papelera" }));
  const empty = screen.getByRole("dialog", { name: "Vaciar papelera" });
  fireEvent.click(within(empty).getByRole("button", { name: "Vaciar papelera" }));
  expect(
    await toasts("assertive").findByText(
      "Se eliminaron 2 elementos; 1 elemento no se pudo eliminar.",
    ),
  ).toBeInTheDocument();
  const emptyCall = calls.find((c) => c.method === "DELETE" && c.path === "/shares/s1/trash");
  expect(emptyCall?.headers["X-CSRF-Token"]).toBe("csrf-ana");
});

test("carga más con next_cursor", async () => {
  const { calls } = setup({
    "GET /shares/s1/trash": (_init, url) =>
      url.searchParams.get("cursor") === "c2"
        ? trashPage([trashEntry("t9", "z.txt")])
        : trashPage(ENTRIES, "c2"),
  });
  await item("informe.pdf");
  fireEvent.click(screen.getByRole("button", { name: "Cargar más" }));
  expect(await item("z.txt")).toBeInTheDocument();
  expect(calls.filter((c) => c.path === "/shares/s1/trash").map((c) => c.params.cursor)).toEqual([
    undefined,
    "c2",
  ]);
  expect(screen.queryByRole("button", { name: "Cargar más" })).not.toBeInTheDocument();
});

test("papelera vacía", async () => {
  setup({ "GET /shares/s1/trash": trashPage([]) }, adminMe);
  expect(await screen.findByRole("heading", { name: "La papelera está vacía" })).toBeInTheDocument();
  expect(
    screen.getByText("Lo que elimines en «peliculas» aparecerá aquí durante 30 días."),
  ).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Vaciar papelera" })).not.toBeInTheDocument();
});

test("sin shares editables no hay papelera que mostrar", async () => {
  mockApi({
    "GET /me": { body: userMe },
    "GET /shares": { body: { shares: [SHARES.shares[1], SHARES.shares[2]] } },
  });
  renderApp("/papelera");
  expect(
    await screen.findByRole("heading", { name: "No hay papeleras disponibles" }),
  ).toBeInTheDocument();
  // Sin papelera no se muestra el aviso de los 30 días.
  expect(screen.queryByText(/Puedes restaurar lo que elimines/)).not.toBeInTheDocument();
});

test.each([
  [403, "FORBIDDEN", "Sin permiso"],
  [403, "SHARE_READ_ONLY", "Carpeta compartida de solo lectura"],
  [503, "SHARE_UNAVAILABLE", "La carpeta compartida no está montada"],
])("error %i %s al listar", async (status, code, title) => {
  setup({ "GET /shares/s1/trash": apiError(status, code, `Mensaje ${code}`) });
  expect(await screen.findByRole("heading", { name: title })).toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent(`Mensaje ${code}`);
  expect(screen.getByRole("button", { name: "Reintentar" })).toBeInTheDocument();
});

test("el share de la URL se respeta", async () => {
  const { calls } = setup({ "GET /shares/s4/trash": trashPage([trashEntry("m1", "tema.mp3")]) }, userMe, "/papelera?share=s4");
  expect(await item("tema.mp3")).toBeInTheDocument();
  await waitFor(() => expect(calls.some((c) => c.path === "/shares/s1/trash")).toBe(false));
});
