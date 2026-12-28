import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { TrashEntry } from "@/types/api";
import { toasts } from "../../../tests/explorer";
import { adminMe, apiError, mockApi, renderApp, userMe, type MockReply } from "../../../tests/utils";
import { folderText } from "@/features/explorer/paths";
import { daysLeftText, emptiedText, restoredText } from "./TrashPage";

const SHARES = {
  shares: [
    { id: "s1", name: "peliculas", kind: "folder", access: "edit", read_only: false, free_bytes: null, total_bytes: null, disk: null, inside: null },
    { id: "s2", name: "archivos", kind: "folder", access: "view", read_only: false, free_bytes: null, total_bytes: null, disk: null, inside: null },
    { id: "s3", name: "copias", kind: "folder", access: "edit", read_only: true, free_bytes: null, total_bytes: null, disk: null, inside: null },
    { id: "s4", name: "musica", kind: "folder", access: "edit", read_only: false, free_bytes: null, total_bytes: null, disk: null, inside: null },
  ],
};

function trashEntry(id: string, originalPath: string, extra: Partial<TrashEntry> = {}): TrashEntry {
  return {
    id,
    share_id: "s1",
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

const TEMA = trashEntry("m1", "tema.mp3", { share_id: "s4" });

function trashPage(entries: TrashEntry[], nextCursor: string | null = null): MockReply {
  return { body: { entries, next_cursor: nextCursor } };
}

/** `GET /trash`, con los recuentos de `all` (por defecto, los de la página). */
function allTrash(entries: TrashEntry[], nextCursor: string | null = null, all = entries): MockReply {
  const ids = [...new Set(all.map((entry) => entry.share_id))];
  const counts = ids.map((id) => ({
    share_id: id,
    count: all.filter((entry) => entry.share_id === id).length,
  }));
  return { body: { entries, next_cursor: nextCursor, counts } };
}

function setup(routes: Parameters<typeof mockApi>[0] = {}, me = userMe, route = "/papelera") {
  const mock = mockApi({
    "GET /me": { body: me },
    "GET /shares": { body: SHARES },
    "GET /trash": allTrash([...ENTRIES, TEMA]),
    "GET /shares/s1/trash": trashPage(ENTRIES),
    "GET /shares/s4/trash": trashPage([TEMA]),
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

/** Opción del filtro por carpeta. */
function chip(name: string) {
  return screen.getByRole("radio", { name: new RegExp(`^${name}`) });
}

function filterNames() {
  const group = screen.getByRole("radiogroup", { name: "Filtrar por carpeta" });
  return within(group)
    .getAllByRole("radio")
    .map((radio) => {
      const label = radio.closest("label")?.cloneNode(true) as HTMLElement;
      label.querySelectorAll("[aria-hidden]").forEach((element) => element.remove());
      return label.textContent;
    });
}

afterEach(() => vi.restoreAllMocks());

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

test("cada elemento lleva el icono de su tipo, como en el explorador", async () => {
  const names: [string, Partial<TrashEntry>, string][] = [
    ["Playa.JPG", {}, "image"],
    ["boda.mkv", {}, "video"],
    ["tema.mp3", {}, "audio"],
    ["informe.pdf", {}, "pdf"],
    ["cuentas.xlsx", {}, "sheet"],
    ["carta.docx", {}, "text"],
    ["copia.tar.gz", {}, "archive"],
    ["datos.json", {}, "code"],
    ["instalador.exe", {}, "file"],
    ["LEEME", {}, "file"],
    [".png", {}, "file"],
    ["fotos.zip", { kind: "dir" }, "folder"],
    ["atajo.pdf", { kind: "symlink" }, "link"],
  ];
  const entries = names.map(([name, extra], index) => trashEntry(`i${index}`, name, extra));
  setup({ "GET /trash": allTrash(entries) });
  for (const [name, , icon] of names) {
    expect((await item(name)).querySelector("[data-icon]")).toHaveAttribute("data-icon", icon);
  }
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
    "Ajustes",
  ]);
  expect(within(nav).getByRole("link", { name: "Papelera" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await waitFor(() => expect(document.title).toBe("Papelera — Discodrilo"));
});

test("abre con lo de todas las carpetas: ruta, autor y días", async () => {
  const { calls } = setup();

  const informe = await item("informe.pdf");
  // Aviso visible de la purga a los 30 días (RF-8).
  expect(screen.getByText(/Puedes restaurar lo que elimines durante 30 días/)).toBeVisible();
  expect(informe).toHaveTextContent("Ubicación original: peliculas/Documentos");
  expect(informe).not.toHaveTextContent("Documentos/informe.pdf");
  expect(informe).toHaveTextContent("Eliminado por luis");
  expect(informe).toHaveTextContent("Se elimina en 12 días");
  expect(await item("Fotos")).toHaveTextContent("Se elimina hoy");
  expect(await item("Fotos")).toHaveTextContent("Eliminado por ana");
  expect(await item("notas.txt")).toHaveTextContent("Ubicación original: peliculas");
  expect(await item("notas.txt")).toHaveTextContent("Se elimina en 1 día");
  // Cada elemento, con el nombre de su carpeta.
  expect(await item("tema.mp3")).toHaveTextContent("Ubicación original: musica");
  expect(screen.getByText("4 elementos")).toBeInTheDocument();
  // Iconos en gris, también las carpetas, como en el explorador (ADR 0027 §73).
  expect(informe.querySelector("svg")).toHaveClass("text-muted");
  expect((await item("Fotos")).querySelector("svg")).toHaveClass("text-muted");
  expect(calls.find((c) => c.path === "/trash")?.params).toMatchObject({ limit: "100" });

  // Usuario sin rol admin: ni borrar definitivamente ni vaciar.
  expect(screen.queryByRole("button", { name: /Eliminar definitivamente/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Vaciar papelera" })).not.toBeInTheDocument();
});

test("filtra por carpeta y vuelve a «Todas»", async () => {
  const { calls } = setup();
  await item("informe.pdf");
  // Solo las que tienen algo, en el orden de las carpetas.
  expect(filterNames()).toEqual(["Todas, 4 elementos", "peliculas, 3 elementos", "musica, 1 elemento"]);
  expect(chip("Todas")).toBeChecked();

  const musica = chip("musica");
  musica.focus();
  fireEvent.click(musica);
  expect(await screen.findByText("musica · 1 elemento")).toBeInTheDocument();
  expect(await item("tema.mp3")).toBeInTheDocument();
  expect(screen.queryByText("informe.pdf")).not.toBeInTheDocument();
  expect(screen.getByTestId("location")).toHaveTextContent("/papelera?share=s4");
  expect(chip("musica")).toBeChecked();
  // La fila no se vuelve a crear mientras carga: el foco del teclado sigue ahí.
  expect(musica).toHaveFocus();

  fireEvent.click(chip("Todas"));
  expect(await item("informe.pdf")).toBeInTheDocument();
  expect(screen.getByTestId("location").textContent).toBe("/papelera");
  expect(calls.some((c) => c.path === "/shares/s1/trash")).toBe(false);
});

test("las carpetas que no caben quedan tras «+N más»", async () => {
  // La fila mide 300 px; cada opción, 80, y «+3 más», también.
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(300);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 80, 36));
  const shares = ["a", "b", "c", "d"].map((id) => ({ ...SHARES.shares[0], id, name: id }));
  setup({
    "GET /shares": { body: { shares } },
    "GET /trash": allTrash(shares.map(({ id }) => trashEntry(`e-${id}`, `${id}.txt`, { share_id: id }))),
    "GET /shares/d/trash": trashPage([trashEntry("e-d", "d.txt", { share_id: "d" })]),
  });
  await item("a.txt");
  expect(filterNames()).toEqual(["Todas, 4 elementos", "a, 1 elemento"]);

  fireEvent.click(screen.getByRole("button", { name: "+3 más" }));
  expect(filterNames()).toHaveLength(5);
  const less = screen.getByRole("button", { name: "Ver menos" });
  expect(less).toHaveAttribute("aria-expanded", "true");
  fireEvent.click(chip("d"));
  expect(await screen.findByText("d · 1 elemento")).toBeInTheDocument();
  fireEvent.click(less);
  // La elegida sigue a la vista.
  expect(filterNames()).toEqual(["Todas, 4 elementos", "d, 1 elemento"]);
  expect(screen.getByRole("button", { name: "+3 más" })).toHaveAttribute("aria-expanded", "false");
});

test("con una sola carpeta no hay filtro y se puede vaciar", async () => {
  setup({ "GET /shares": { body: { shares: [SHARES.shares[0]] } }, "GET /trash": allTrash(ENTRIES) }, adminMe);
  expect(await item("informe.pdf")).toBeInTheDocument();
  expect(screen.getByText("3 elementos")).toBeInTheDocument();
  expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Vaciar papelera" })).toBeInTheDocument();
});

test("con varias carpetas y todo en una misma no hay filtro (ADR 0027 §138)", async () => {
  setup({ "GET /trash": allTrash(ENTRIES) }, adminMe);
  expect(await item("informe.pdf")).toBeInTheDocument();
  expect(screen.getByText("3 elementos")).toBeInTheDocument();
  expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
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
  expect(within(confirm).getByRole("status")).toHaveTextContent("No se puede deshacer.");
  fireEvent.click(within(confirm).getByRole("button", { name: "Eliminar definitivamente" }));
  expect(await toasts().findByText("«Fotos» se eliminó definitivamente.")).toBeInTheDocument();
  expect(calls.some((c) => c.method === "DELETE" && c.path === "/shares/s1/trash/t2")).toBe(true);

  // Con una carpeta elegida se vacía solo esa.
  fireEvent.click(chip("peliculas"));
  await screen.findByText("peliculas · 3 elementos");
  fireEvent.click(screen.getByRole("button", { name: "Vaciar papelera" }));
  const empty = screen.getByRole("dialog", { name: "Vaciar papelera" });
  expect(empty).toHaveTextContent("todos los elementos de la papelera de «peliculas»");
  expect(within(empty).getByRole("status")).toHaveTextContent("No se puede deshacer.");
  fireEvent.click(within(empty).getByRole("button", { name: "Vaciar papelera" }));
  expect(
    await toasts("assertive").findByText(
      "Se eliminaron 2 elementos; 1 elemento no se pudo eliminar.",
    ),
  ).toBeInTheDocument();
  const emptyCall = calls.find((c) => c.method === "DELETE" && c.path === "/shares/s1/trash");
  expect(emptyCall?.headers["X-CSRF-Token"]).toBe("csrf-ana");
  expect(calls.some((c) => c.method === "DELETE" && c.path === "/trash")).toBe(false);
});

test("admin: con «Todas» se vacían todas las carpetas", async () => {
  let emptied = false;
  const { calls } = setup(
    {
      "GET /trash": () => (emptied ? allTrash([]) : allTrash([...ENTRIES, TEMA])),
      "DELETE /trash": () => {
        emptied = true;
        return { body: { purged: 4, failed: 0 } };
      },
    },
    adminMe,
  );
  await item("informe.pdf");
  const open = () => fireEvent.click(screen.getByRole("button", { name: "Vaciar papelera" }));
  const dialog = () =>
    screen.getByRole("dialog", { name: "Vaciar la papelera de todas las carpetas" });

  open();
  expect(dialog()).toHaveTextContent(
    "Se eliminará definitivamente todo lo que hay en la papelera: 4 elementos en 2 carpetas.",
  );
  expect(within(dialog()).getByRole("status")).toHaveTextContent("No se puede deshacer.");
  fireEvent.click(within(dialog()).getByRole("button", { name: "Cancelar" }));
  expect(calls.some((c) => c.method === "DELETE")).toBe(false);

  open();
  fireEvent.click(within(dialog()).getByRole("button", { name: "Vaciar todo" }));
  expect(
    await toasts().findByText("Papelera vaciada. Se eliminaron 4 elementos."),
  ).toBeInTheDocument();
  expect(await screen.findByRole("heading", { name: "La papelera está vacía" })).toBeInTheDocument();
  expect(calls.filter((c) => c.method === "DELETE").map((c) => c.path)).toEqual(["/trash"]);
});

test("si falla al vaciar todas, el diálogo lo dice y la lista se actualiza", async () => {
  const { calls } = setup(
    { "DELETE /trash": apiError(500, "INTERNAL_ERROR", "Error interno.") },
    adminMe,
  );
  await item("informe.pdf");
  fireEvent.click(screen.getByRole("button", { name: "Vaciar papelera" }));
  const dialog = screen.getByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Vaciar todo" }));
  expect(await within(dialog).findByText("Error interno.")).toBeInTheDocument();
  // Puede haberse vaciado una parte.
  await waitFor(() =>
    expect(calls.filter((c) => c.method === "GET" && c.path === "/trash")).toHaveLength(2),
  );
});

test("carga más con next_cursor", async () => {
  const all = [...ENTRIES, trashEntry("t9", "z.txt")];
  const { calls } = setup({
    "GET /trash": (_init, url) =>
      url.searchParams.get("cursor") === "c2"
        ? allTrash([trashEntry("t9", "z.txt")], null, all)
        : allTrash(ENTRIES, "c2", all),
  });
  await item("informe.pdf");
  // El número es el del total, no el de lo cargado.
  expect(screen.getByText("4 elementos")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Cargar más" }));
  expect(await item("z.txt")).toBeInTheDocument();
  expect(calls.filter((c) => c.path === "/trash").map((c) => c.params.cursor)).toEqual([
    undefined,
    "c2",
  ]);
  expect(screen.queryByRole("button", { name: "Cargar más" })).not.toBeInTheDocument();
});

test("papelera vacía", async () => {
  setup({ "GET /trash": allTrash([]) }, adminMe);
  expect(await screen.findByRole("heading", { name: "La papelera está vacía" })).toBeInTheDocument();
  expect(
    screen.getByText("Lo que elimines en tus carpetas aparecerá aquí durante 30 días."),
  ).toBeInTheDocument();
  expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Vaciar papelera" })).not.toBeInTheDocument();
});

test("carpeta elegida y vacía: sigue en el filtro, con 0", async () => {
  setup(
    { "GET /trash": allTrash(ENTRIES), "GET /shares/s4/trash": trashPage([]) },
    userMe,
    "/papelera?share=s4",
  );
  expect(
    await screen.findByText("Lo que elimines en «musica» aparecerá aquí durante 30 días."),
  ).toBeInTheDocument();
  expect(filterNames()).toEqual(["Todas, 3 elementos", "peliculas, 3 elementos", "musica, 0 elementos"]);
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
  setup(
    { "GET /shares/s1/trash": apiError(status, code, `Mensaje ${code}`) },
    userMe,
    "/papelera?share=s1",
  );
  expect(await screen.findByRole("heading", { name: title })).toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent(`Mensaje ${code}`);
  expect(screen.getByRole("button", { name: "Reintentar" })).toBeInTheDocument();
  // El filtro sigue para ir a otra carpeta.
  expect(chip("Todas")).toBeInTheDocument();
});

test("el share de la URL se respeta; si no tiene papelera, «Todas»", async () => {
  const { unmount } = setup({}, userMe, "/papelera?share=s4");
  expect(await item("tema.mp3")).toBeInTheDocument();
  expect(screen.queryByText("informe.pdf")).not.toBeInTheDocument();
  unmount();

  const { calls } = setup({}, userMe, "/papelera?share=s2");
  expect(await item("informe.pdf")).toBeInTheDocument();
  expect(chip("Todas")).toBeChecked();
  expect(calls.some((c) => c.path === "/shares/s2/trash")).toBe(false);
});
