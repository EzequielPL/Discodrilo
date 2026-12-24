import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { Entry } from "@/types/api";
import { adminMe, mockApi, renderApp, userMe } from "../../../tests/utils";

const SHARES = [
  { id: "s1", name: "peliculas", access: "edit", read_only: false, free_bytes: null },
  { id: "s2", name: "archivos", access: "view", read_only: true, free_bytes: null },
];
const KEY = `discodrilo:busquedas:${userMe.id}`;

function file(path: string): Entry {
  return {
    name: path.split("/").at(-1)!,
    path,
    kind: "file",
    size: 1,
    modified: "2026-03-14T10:30:00Z",
    mime: "text/plain",
    symlink: false,
    disabled: false,
  };
}

function setup(route = "/", { shares = SHARES, me = userMe } = {}) {
  const found = (name: string) => ({
    body: {
      query: "x",
      results: [file(`Docs/${name}-1.txt`), file(`Docs/${name}-2.txt`)],
      truncated: false,
      limit_reason: null,
    },
  });
  const empty = { body: { path: "", entries: [], next_cursor: null, total: 0 } };
  const { calls } = mockApi({
    "GET /me": { body: me },
    "GET /shares": { body: { shares } },
    "GET /shares/s1/entries": empty,
    "GET /shares/s2/entries": empty,
    "GET /shares/s1/search": found("uno"),
    "GET /shares/s2/search": found("dos"),
  });
  renderApp(route);
  return {
    searches: () =>
      calls
        .filter((call) => call.path.endsWith("/search"))
        .map((call) => [call.path.split("/")[2], call.params.q]),
  };
}

const store = (items: [shareId: string, query: string][], key = KEY) =>
  localStorage.setItem(key, JSON.stringify(items.map(([shareId, query]) => ({ shareId, query }))));
const stored = () =>
  (JSON.parse(localStorage.getItem(KEY) ?? "[]") as { shareId: string; query: string }[]).map(
    (item) => [item.shareId, item.query],
  );

/** Espera a la lupa (llega con las carpetas) y abre el buscador con ella. */
async function open() {
  const button = await screen.findByRole("button", { name: "Buscar" });
  button.focus();
  fireEvent.click(button);
  return screen.getByRole("dialog", { name: "Buscar" });
}

const box = () => screen.getByRole("searchbox", { name: /^Buscar en / });
const type = (value: string) => fireEvent.change(box(), { target: { value } });
const ctrlF = (init: KeyboardEventInit = {}) =>
  // `false` si se canceló la acción del navegador.
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "f", ctrlKey: true, ...init });
const recent = () =>
  within(screen.getByRole("list", { name: "Búsquedas recientes" }))
    .getAllByRole("listitem")
    .map((item) => item.textContent);

beforeEach(() => localStorage.clear());

describe("Buscador › abrir y cerrar", () => {
  test("en Inicio solo se ve la lupa; abre la barra y al cerrar recupera el foco", async () => {
    setup();
    const dialog = await open();
    expect(box()).toHaveFocus();
    // Sin historial, solo la barra (y la carpeta en la que buscar).
    expect(within(dialog).queryByRole("list")).not.toBeInTheDocument();
    fireEvent.keyDown(box(), { key: "Escape" });
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Buscar" })).toHaveFocus();

    await open();
    fireEvent.click(screen.getByRole("button", { name: "Cerrar buscador" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  test("un clic fuera cierra, salvo si empezó dentro", async () => {
    setup();
    const dialog = await open();
    fireEvent.pointerDown(box());
    fireEvent.click(dialog);
    expect(dialog).toBeInTheDocument();
    fireEvent.pointerDown(dialog);
    fireEvent.click(dialog);
    expect(dialog).not.toBeInTheDocument();
  });

  test.each([
    ["Ctrl+F", {}],
    ["⌘F", { ctrlKey: false, metaKey: true }],
    ["Ctrl+F con mayúsculas fijas", { key: "F" }],
  ])("%s abre desde cualquier página; repetido, queda para el navegador", async (_name, init) => {
    setup("/cuenta");
    await screen.findByRole("heading", { level: 1, name: "Mi cuenta" });
    await waitFor(() => expect(ctrlF(init)).toBe(false));
    expect(box()).toHaveFocus();
    expect(ctrlF(init)).toBe(true);
  });

  test("Ctrl+F no se toma con otro diálogo abierto ni con otras combinaciones", async () => {
    setup("/s/s1/");
    await screen.findByRole("button", { name: "Buscar" });
    expect(ctrlF({ shiftKey: true })).toBe(true);
    expect(ctrlF({ altKey: true })).toBe(true);
    fireEvent.click(await screen.findByRole("button", { name: "Nueva carpeta" }));
    expect(ctrlF()).toBe(true);
    expect(screen.queryByRole("dialog", { name: "Buscar" })).not.toBeInTheDocument();
  });

  test("sin carpetas no hay lupa ni atajo", async () => {
    setup("/", { shares: [] });
    await screen.findByRole("heading", { name: "Todavía no tienes acceso a ninguna carpeta" });
    expect(screen.queryByRole("button", { name: "Buscar" })).not.toBeInTheDocument();
    expect(ctrlF()).toBe(true);
  });
});

describe("Buscador › carpeta", () => {
  test("en el explorador busca en la que se ve, sin elegir", async () => {
    const { searches } = setup("/s/s2/");
    await open();
    expect(box()).toHaveAttribute("placeholder", "Buscar en archivos…");
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
    type("dos");
    await screen.findByRole("list", { name: "Resultados" });
    expect(searches()).toEqual([["s2", "dos"]]);
  });

  test("en Inicio se elige; cambiarla repite la búsqueda en la nueva, nunca en todas", async () => {
    const { searches } = setup();
    await open();
    const group = screen.getByRole("radiogroup", { name: "Carpeta en la que buscar" });
    expect(within(group).getByRole("radio", { name: "peliculas" })).toBeChecked();
    type("nota");
    expect(await screen.findByRole("button", { name: /^uno-1\.txt/ })).toBeInTheDocument();
    fireEvent.click(within(group).getByRole("radio", { name: "archivos" }));
    expect(box()).toHaveAccessibleName("Buscar en archivos");
    expect(await screen.findByRole("button", { name: /^dos-1\.txt/ })).toBeInTheDocument();
    expect(searches()).toEqual([
      ["s1", "nota"],
      ["s2", "nota"],
    ]);
  });

  test("con una sola carpeta no se pregunta; el resultado se abre en el visor", async () => {
    setup("/", { shares: [SHARES[0]!] });
    await open();
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
    type("uno");
    fireEvent.click(await screen.findByRole("button", { name: /^uno-2\.txt/ }));
    await waitFor(() =>
      expect(screen.getByTestId("location")).toHaveTextContent("/s/s1/Docs?ver=uno-2.txt"),
    );
    expect(screen.queryByRole("dialog", { name: "Buscar" })).not.toBeInTheDocument();
    expect(stored()).toEqual([["s1", "uno"]]);
  });
});

describe("Buscador › historial", () => {
  test("se guarda al pulsar Intro, no al escribir; sin repetir y la última primero", async () => {
    store([
      ["s1", "Canción"],
      ["s1", "acta"],
    ]);
    setup("/s/s1/");
    await open();
    expect(recent()).toEqual(["Canción", "acta"]);
    type("cancion");
    await screen.findByRole("list", { name: "Resultados" });
    expect(stored()).toHaveLength(2);
    fireEvent.submit(screen.getByRole("search"));
    // Mismo criterio que la búsqueda: sin distinguir mayúsculas ni acentos.
    expect(stored()).toEqual([
      ["s1", "cancion"],
      ["s1", "acta"],
    ]);
    // Con los resultados ya a la vista, Intro pasa al primero.
    expect(screen.getByRole("button", { name: /^uno-1\.txt/ })).toHaveFocus();
  });

  test("Intro sin esperar al retardo busca al momento", async () => {
    const { searches } = setup("/s/s1/");
    await open();
    type("nota");
    fireEvent.submit(screen.getByRole("search"));
    expect(screen.getByText("Buscando…")).toBeInTheDocument();
    await screen.findByRole("list", { name: "Resultados" });
    expect(searches()).toEqual([["s1", "nota"]]);
  });

  test("repetir una búsqueda reciente la hace en su carpeta", async () => {
    store([
      ["s1", "acta"],
      ["s2", "factura"],
    ]);
    const { searches } = setup();
    await open();
    expect(recent()).toEqual(["actaen peliculas", "facturaen archivos"]);
    fireEvent.click(screen.getByRole("button", { name: /^factura/ }));
    expect(box()).toHaveValue("factura");
    expect(box()).toHaveAccessibleName("Buscar en archivos");
    await screen.findByRole("list", { name: "Resultados" });
    expect(searches()).toEqual([["s2", "factura"]]);
    expect(stored()[0]).toEqual(["s2", "factura"]);
  });

  test("fuera del explorador se parte de la carpeta de la última búsqueda", async () => {
    store([["s2", "factura"]]);
    setup();
    await open();
    expect(box()).toHaveAccessibleName("Buscar en archivos");
  });

  test("flechas: de la barra a las recientes y vuelta", async () => {
    store([
      ["s1", "uno"],
      ["s1", "dos"],
    ]);
    setup("/s/s1/");
    await open();
    const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
    press("ArrowUp");
    expect(box()).toHaveFocus();
    press("ArrowDown");
    expect(screen.getByRole("button", { name: "uno" })).toHaveFocus();
    press("ArrowDown");
    press("ArrowDown");
    expect(screen.getByRole("button", { name: "dos" })).toHaveFocus();
    press("ArrowUp");
    press("ArrowUp");
    expect(box()).toHaveFocus();
  });

  test("quitar una y borrar todas; en el explorador, solo las de esa carpeta", async () => {
    store([
      ["s1", "uno"],
      ["s2", "otra"],
      ["s1", "dos"],
    ]);
    setup("/s/s1/");
    await open();
    expect(recent()).toEqual(["uno", "dos"]);
    fireEvent.click(screen.getByRole("button", { name: "Quitar «uno» del historial" }));
    expect(recent()).toEqual(["dos"]);
    expect(box()).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Borrar historial" }));
    expect(screen.queryByRole("list", { name: "Búsquedas recientes" })).not.toBeInTheDocument();
    expect(stored()).toEqual([["s2", "otra"]]);
  });

  test("no muestra las de otra cuenta ni las de carpetas sin acceso", async () => {
    store([["s1", "de otra cuenta"]], `discodrilo:busquedas:${adminMe.id}`);
    store([
      ["retirada", "secreto"],
      ["s1", "mía"],
    ]);
    setup();
    await open();
    expect(recent()).toEqual(["míaen peliculas"]);
    expect(box()).toHaveAccessibleName("Buscar en peliculas");
  });

  test("con el almacenamiento dañado o bloqueado, se busca igual", async () => {
    localStorage.setItem(KEY, "{no es json");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("bloqueado");
    });
    setup("/s/s1/");
    await open();
    type("uno");
    fireEvent.submit(screen.getByRole("search"));
    expect(await screen.findByRole("list", { name: "Resultados" })).toBeInTheDocument();
  });
});
