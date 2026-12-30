import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { Entry } from "@/types/api";
import { share } from "../../../tests/explorer";
import { adminMe, apiError, mockApi, renderApp, userMe, type MockReply } from "../../../tests/utils";

const SHARES = [
  share("s1", "peliculas"),
  share("s2", "archivos", { access: "view", read_only: true }),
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

function found(name: string, count = 2, limit_reason: "count" | "timeout" | null = null) {
  const results = Array.from({ length: count }, (_, index) => file(`Docs/${name}-${index + 1}.txt`));
  return { body: { query: "x", results, truncated: limit_reason !== null, limit_reason } };
}

interface Options {
  shares?: typeof SHARES;
  me?: typeof userMe;
  /** Respuestas de búsqueda distintas de las habituales, por carpeta. */
  replies?: Record<string, MockReply | MockReply[]>;
}

function setup(route = "/", { shares = SHARES, me = userMe, replies = {} }: Options = {}) {
  const empty = { body: { path: "", entries: [], next_cursor: null, total: 0, folders: 0 } };
  const { calls, fetchMock } = mockApi({
    "GET /me": { body: me },
    "GET /shares": { body: { shares } },
    "GET /shares/s1/entries": empty,
    "GET /shares/s2/entries": empty,
    "GET /shares/s1/search": replies.s1 ?? found("uno"),
    "GET /shares/s2/search": replies.s2 ?? found("dos"),
    "GET /shares/s3/search": replies.s3 ?? found("tres"),
  });
  renderApp(route);
  return {
    fetchMock,
    searches: () =>
      calls
        .filter((call) => call.path.endsWith("/search"))
        .map((call) => [call.path.split("/")[2], call.params.q]),
    /** Carpeta por la que empieza cada búsqueda. */
    starts: () =>
      calls.filter((call) => call.path.endsWith("/search")).map((call) => call.params.from ?? ""),
  };
}

const store = (items: [shareId: string | null, query: string][], key = KEY) =>
  localStorage.setItem(key, JSON.stringify(items.map(([shareId, query]) => ({ shareId, query }))));
const stored = () =>
  (JSON.parse(localStorage.getItem(KEY) ?? "[]") as { shareId: string | null; query: string }[]).map(
    (item) => [item.shareId, item.query],
  );

// Inicio tiene un campo a lo ancho (ADR 0027 §115); el explorador, la lupa.
const OPENER = { name: /^Buscar( archivos y carpetas)?$/ };

/** Espera al botón (llega con las carpetas) y abre el buscador con él. */
async function open() {
  const button = await screen.findByRole("button", OPENER);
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
  test("en Inicio solo se ve el campo; abre la barra y al cerrar recupera el foco", async () => {
    setup();
    const dialog = await open();
    expect(box()).toHaveFocus();
    // Sin historial, solo la barra (y la carpeta en la que buscar).
    expect(within(dialog).queryByRole("list")).not.toBeInTheDocument();
    fireEvent.keyDown(box(), { key: "Escape" });
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Buscar archivos y carpetas" })).toHaveFocus();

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
    // Con la carpeta vacía hay dos: el de la barra y el de la zona de soltar.
    fireEvent.click((await screen.findAllByRole("button", { name: "Nueva carpeta" }))[0]!);
    expect(ctrlF()).toBe(true);
    expect(screen.queryByRole("dialog", { name: "Buscar" })).not.toBeInTheDocument();
  });

  test("sin carpetas no hay campo ni atajo", async () => {
    setup("/", { shares: [] });
    await screen.findByRole("heading", { name: "Todavía no tienes acceso a ninguna carpeta" });
    expect(screen.queryByRole("button", OPENER)).not.toBeInTheDocument();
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

  test("en Inicio busca en todas, agrupado por carpeta; elegir una no repite la petición", async () => {
    const { searches } = setup();
    await open();
    expect(box()).toHaveAttribute("placeholder", "Buscar en todas las carpetas…");
    const group = screen.getByRole("radiogroup", { name: "Carpeta en la que buscar" });
    expect(within(group).getByRole("radio", { name: "Todas" })).toBeChecked();
    type("nota");
    expect(await screen.findByText("4 resultados.")).toBeInTheDocument();
    const names = (list: string) =>
      within(screen.getByRole("list", { name: list }))
        .getAllByRole("button")
        .map((button) => button.textContent);
    expect(names("peliculas")[0]).toMatch(/^uno-1\.txten peliculas\/Docs/);
    expect(names("archivos")[0]).toMatch(/^dos-1\.txten archivos\/Docs/);

    fireEvent.click(within(group).getByRole("radio", { name: "archivos" }));
    expect(box()).toHaveAccessibleName("Buscar en archivos");
    expect(names("Resultados")).toHaveLength(2);
    expect(screen.getByText("2 resultados.")).toBeInTheDocument();
    expect(searches()).toEqual([
      ["s1", "nota"],
      ["s2", "nota"],
    ]);
  });

  test("un resultado de todas se abre en su carpeta y se guarda como búsqueda en todas", async () => {
    setup();
    await open();
    type("nota");
    fireEvent.click(await screen.findByRole("button", { name: /^dos-2\.txt/ }));
    await waitFor(() =>
      expect(screen.getByTestId("location")).toHaveTextContent("/s/s2/Docs?ver=dos-2.txt"),
    );
    expect(stored()).toEqual([[null, "nota"]]);
  });

  test("de cada carpeta salen los 8 primeros y un botón para verlos todos", async () => {
    const { searches } = setup("/", { replies: { s1: found("uno", 200, "count") } });
    await open();
    type("nota");
    const list = await screen.findByRole("list", { name: "peliculas" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(8);
    // El límite se avisa al verlos todos.
    expect(screen.queryByText(/Se muestran los primeros 200/)).not.toBeInTheDocument();
    const more = screen.getByRole("button", { name: "Ver los primeros 200 de peliculas" });
    // Las flechas pasan por él, entre una carpeta y la siguiente.
    within(list).getByRole("button", { name: /^uno-8\.txt/ }).focus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(more).toHaveFocus();
    await screen.findByRole("list", { name: "archivos" });
    fireEvent.keyDown(more, { key: "ArrowDown" });
    expect(screen.getByRole("button", { name: /^dos-1\.txt/ })).toHaveFocus();

    fireEvent.click(more);
    expect(screen.getByRole("radio", { name: "peliculas" })).toBeChecked();
    expect(box()).toHaveFocus();
    expect(
      within(screen.getByRole("list", { name: "Resultados" })).getAllByRole("listitem"),
    ).toHaveLength(200);
    expect(screen.getByText(/Se muestran los primeros 200/)).toBeInTheDocument();
    expect(searches()).toHaveLength(2);
  });

  test("si falla una, las demás se ven igual y se puede reintentar", async () => {
    setup("/", {
      replies: {
        s1: [apiError(503, "SHARE_UNAVAILABLE", "La carpeta no está disponible."), found("uno")],
      },
    });
    await open();
    type("nota");
    expect(await screen.findByRole("list", { name: "archivos" })).toBeInTheDocument();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "No se pudo buscar en peliculas. La carpeta no está disponible.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Reintentar en peliculas" }));
    expect(await screen.findByRole("list", { name: "peliculas" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  test("si fallan todas, un solo error que las reintenta", async () => {
    const down = apiError(503, "SHARE_UNAVAILABLE", "La carpeta no está disponible.");
    setup("/", { replies: { s1: [down, found("uno")], s2: [down, found("dos")] } });
    await open();
    type("nota");
    fireEvent.click(await screen.findByRole("button", { name: "Reintentar" }));
    expect(await screen.findByText("4 resultados.")).toBeInTheDocument();
  });

  test("sin resultados en ninguna, un solo aviso; si alguna falló, lo dice de las demás", async () => {
    const down = apiError(503, "SHARE_UNAVAILABLE", "La carpeta no está disponible.");
    setup("/", { replies: { s1: found("", 0), s2: [found("", 0), down] } });
    const dialog = await open();
    const headings = () =>
      within(dialog)
        .getAllByRole("heading")
        .map((heading) => heading.textContent);
    type("nota");
    await within(dialog).findByRole("heading", { name: /^No hay resultados/ });
    expect(headings()).toEqual(["No hay resultados para «nota» en ninguna carpeta"]);
    type("acta");
    await within(dialog).findByRole("alert");
    await within(dialog).findByRole("heading", { name: /«acta»/ });
    expect(headings()).toEqual(["archivos", "No hay resultados para «acta» en las demás carpetas"]);
  });

  test("sin resultados y sin tiempo para mirarlo todo, un solo aviso", async () => {
    setup("/", { replies: { s1: found("", 0, "timeout"), s2: found("", 0) } });
    const dialog = await open();
    type("nota");
    await within(dialog).findByRole("heading", { name: "«nota» no ha aparecido todavía" });
    expect(within(dialog).getAllByRole("heading")).toHaveLength(1);
    expect(within(dialog).getAllByText(/No dio tiempo a mirar/)).toHaveLength(1);
    expect(within(dialog).getByText(/a mirar todas las carpetas\. Abre/)).toBeInTheDocument();
  });

  test("en el explorador empieza por la carpeta abierta", async () => {
    const { starts } = setup("/s/s1/Viajes/a%26b");
    await open();
    type("uno");
    expect(await screen.findByText("2 resultados.")).toBeInTheDocument();
    expect(starts()).toEqual(["Viajes/a&b"]);
  });

  test("al buscar en todas no se empieza por ninguna carpeta", async () => {
    const { starts } = setup();
    await open();
    type("nota");
    expect(await screen.findByText("4 resultados.")).toBeInTheDocument();
    expect(starts()).toEqual(["", ""]);
  });

  test("lanza dos búsquedas a la vez; al cambiar el texto, la que esperaba no sale", async () => {
    const shares = [...SHARES, { ...SHARES[0]!, id: "s3", name: "series" }];
    const { searches, fetchMock } = setup("/", { shares });
    await open();
    // Las búsquedas de «lenta» solo acaban al cancelarlas.
    const reply = fetchMock.getMockImplementation()!;
    const slow: string[] = [];
    fetchMock.mockImplementation((input, init) => {
      if (!String(input).includes("q=lenta")) return reply(input, init);
      slow.push(String(input));
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("", "AbortError")));
      });
    });
    type("lenta");
    fireEvent.submit(screen.getByRole("search"));
    await waitFor(() => expect(slow).toHaveLength(2));
    type("nota");
    fireEvent.submit(screen.getByRole("search"));
    expect(await screen.findByText("6 resultados.")).toBeInTheDocument();
    expect(slow).toHaveLength(2);
    expect(searches()).toEqual([
      ["s1", "nota"],
      ["s2", "nota"],
      ["s3", "nota"],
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

  test("fuera del explorador se parte siempre de todas; una de todas se repite en todas", async () => {
    store([
      ["s2", "factura"],
      [null, "acta"],
    ]);
    const { searches } = setup();
    await open();
    expect(box()).toHaveAccessibleName("Buscar en todas las carpetas");
    expect(recent()).toEqual(["facturaen archivos", "actaen todas"]);
    fireEvent.click(screen.getByRole("button", { name: /^acta/ }));
    await screen.findByText("4 resultados.");
    expect(searches().map(([share]) => share)).toEqual(["s1", "s2"]);
    expect(stored()[0]).toEqual([null, "acta"]);
  });

  test("en el explorador no salen las hechas en todas", async () => {
    store([
      [null, "acta"],
      ["s1", "uno"],
    ]);
    setup("/s/s1/");
    await open();
    expect(recent()).toEqual(["uno"]);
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

describe("Buscador › un disco y una carpeta de dentro", () => {
  test("lo que está en los dos sale una vez, en la de dentro, y el recuento cuadra", async () => {
    const results = (paths: string[]) => ({
      body: { query: "x", results: paths.map(file), truncated: false, limit_reason: null },
    });
    setup("/", {
      shares: [
        share("s1", "disco1", { kind: "disk" }),
        share("s2", "series", { inside: { share_id: "s1", path: "Media/Series" } }),
      ],
      replies: {
        s1: results(["uno.txt", "Media/Series/uno-2.txt"]),
        s2: results(["uno-2.txt"]),
      },
    });
    await open();
    type("uno");
    expect(await screen.findByText("2 resultados.")).toBeInTheDocument();
    const items = (name: string) =>
      within(screen.getByRole("list", { name }))
        .getAllByRole("listitem")
        .map((item) => item.querySelector(".font-medium")?.textContent);
    expect(items("disco1")).toEqual(["uno.txt"]);
    expect(items("series")).toEqual(["uno-2.txt"]);
    const heading = screen.getByRole("heading", { level: 2, name: "disco1" });
    expect(heading.querySelector("[data-icon='disk']")).not.toBeNull();
  });
});

describe("Buscador › carpetas compartidas por su nombre (§145)", () => {
  // En el buscador: Inicio, debajo, tiene otra lista con ese nombre.
  const list = () =>
    within(screen.getByRole("dialog", { name: "Buscar" })).queryByRole("list", {
      name: "Carpetas compartidas",
    });
  const shared = () => within(list()!).getAllByRole("button");

  test("en todas salen delante, cuentan y se abren, aunque dentro no haya nada", async () => {
    setup("/", { replies: { s1: found("", 0), s2: found("", 0) } });
    await open();
    type("pelic");
    expect(await screen.findByText("1 resultado.")).toBeInTheDocument();
    expect(shared().map((item) => item.textContent)).toEqual(["peliculas"]);
    expect(screen.queryByText(/No hay resultados/)).not.toBeInTheDocument();
    fireEvent.click(shared()[0]!);
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/s/s1/"));
  });

  test("se ven aunque fallen las búsquedas", async () => {
    const down = apiError(503, "SHARE_UNAVAILABLE", "La carpeta no está disponible.");
    setup("/", { replies: { s1: down, s2: down } });
    await open();
    type("archivos");
    expect(await screen.findByRole("button", { name: "Reintentar" })).toBeInTheDocument();
    expect(shared()).toHaveLength(1);
  });

  test("al buscar en una sola, no", async () => {
    setup("/s/s1/");
    await open();
    type("pelic");
    await screen.findByRole("list", { name: "Resultados" });
    expect(list()).not.toBeInTheDocument();
  });
});
