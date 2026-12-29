import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { Entry } from "@/types/api";
import {
  dataRows,
  dir,
  file,
  page,
  row,
  share,
  SHARES,
  sizeVirtualizer,
  stubCompactScreen,
  trashRequests,
} from "../../../tests/explorer";
import { apiError, mockApi, renderApp, userMe } from "../../../tests/utils";

sizeVirtualizer();
beforeEach(() => localStorage.clear());

/** `count` carpetas: C01, C02… */
const folders = (count: number) =>
  Array.from({ length: count }, (_, i) => dir(`C${String(i + 1).padStart(2, "0")}`));
const FILES = [file("informe.pdf"), file("notas.txt")];
const ROOT = [...folders(10), ...FILES];

type Routes = Parameters<typeof mockApi>[0];

function setup(entries: Entry[] = ROOT, routes: Routes = {}, route = "/s/s1/") {
  const mock = mockApi({
    "GET /me": { body: userMe },
    "GET /shares": { body: SHARES },
    "GET /shares/s1/entries": page(entries),
    ...routes,
  });
  return { ...mock, ...renderApp(route) };
}

const cards = () => screen.getByRole("grid", { name: "Carpetas de peliculas" });
const table = () => screen.getByRole("grid", { name: "Archivos de peliculas" });
const entryNames = (rows: HTMLElement[]) =>
  rows.map((item) => ROOT.find((entry) => within(item).queryByText(entry.name))?.name);
const shown = (grid: HTMLElement) =>
  entryNames(
    within(grid)
      .getAllByRole("row")
      .filter((item) => item.hasAttribute("data-index")),
  );
const selected = () => entryNames(screen.queryAllByRole("row", { selected: true }));
const expander = (name = "Ver las 10 carpetas") => screen.getByRole("button", { name });
const press = (key: string, init: KeyboardEventInit = {}) =>
  fireEvent.keyDown(document.activeElement!, { key, ...init });
const expectFocus = (name: string) =>
  waitFor(async () => expect(await row(name)).toHaveFocus());

describe("Explorador › control de vista", () => {
  const option = (name: string) =>
    within(screen.getByRole("radiogroup", { name: "Vista" })).getByRole("radio", { name });

  test("empieza en Cuadrícula; Lista pone las carpetas en su tabla, sin tocar la de archivos, y se recuerda", async () => {
    const { unmount } = setup();
    await dataRows();
    expect(option("Cuadrícula")).toBeChecked();
    // No solo color: la elegida lleva además una marca.
    expect(screen.getByTitle("Cuadrícula").querySelectorAll("svg")).toHaveLength(2);
    expect(screen.getByTitle("Lista").querySelectorAll("svg")).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 2, name: "Carpetas" })).toBeVisible();
    expect(screen.getByRole("heading", { level: 2, name: "Archivos" })).toBeVisible();

    const headers = () =>
      within(table())
        .getAllByRole("columnheader")
        .map((header) => header.textContent);
    const before = headers();

    fireEvent.click(option("Lista"));
    // Las mismas que en tarjetas, y el resto con «Ver las N carpetas».
    await waitFor(() => expect(within(cards()).getAllByRole("columnheader")).toHaveLength(2));
    expect(shown(cards())).toEqual(ROOT.slice(0, 8).map((entry) => entry.name));
    expect(cards()).toHaveAttribute("aria-rowcount", "11");
    expect(expander()).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("heading", { level: 2, name: "Carpetas" })).toBeVisible();
    expect(screen.getByRole("heading", { level: 2, name: "Archivos" })).toBeVisible();
    await waitFor(() => expect(shown(table())).toEqual(["informe.pdf", "notas.txt"]));
    expect(table()).toHaveAttribute("aria-rowcount", "3");
    expect(headers()).toEqual(before);
    unmount();

    setup();
    await dataRows();
    expect(option("Lista")).toBeChecked();
    expect(within(cards()).getAllByRole("columnheader")).toHaveLength(2);
    expect(screen.getAllByRole("grid")).toHaveLength(2);
  });

  test("con selección cede el sitio a sus acciones", async () => {
    setup();
    fireEvent.click(await row("C01"));
    expect(screen.queryByRole("radiogroup", { name: "Vista" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Quitar selección" }));
    expect(screen.getByRole("radiogroup", { name: "Vista" })).toBeInTheDocument();
    expect(await row("C01")).toHaveFocus();
  });

  test("sin subcarpetas no está: no cambiaría nada; el orden sí (ADR 0027 §131)", async () => {
    setup(FILES);
    await dataRows();
    expect(screen.queryByRole("radiogroup", { name: "Vista" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Orden:/ })).toBeInTheDocument();
  });

  test("en una carpeta vacía no está", async () => {
    setup([]);
    await screen.findByText("Esta carpeta está vacía");
    expect(screen.queryByRole("radiogroup", { name: "Vista" })).not.toBeInTheDocument();
  });
});

describe("Explorador › tarjetas de carpetas", () => {
  test("se ven 8 y «Ver las N carpetas» despliega el resto; la tabla, solo con archivos", async () => {
    setup();
    await dataRows();
    expect(shown(cards())).toEqual(ROOT.slice(0, 8).map((entry) => entry.name));
    expect(cards()).toHaveAttribute("aria-rowcount", "10");
    expect(shown(table())).toEqual(["informe.pdf", "notas.txt"]);
    expect(table()).toHaveAttribute("aria-rowcount", "3");
    expect(within(await row("C01")).queryByRole("checkbox")).not.toBeInTheDocument();
    expect(expander()).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(expander());
    expect(shown(cards())).toHaveLength(10);
    // Se sigue por la primera de las que aparecen, sin seleccionarla.
    await expectFocus("C09");
    expect(selected()).toEqual([]);

    expect(expander("Ver menos")).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(expander("Ver menos"));
    expect(shown(cards())).toHaveLength(8);
  });

  test("con 8 no hay botón; sin archivos, ni tabla ni «Archivos»", async () => {
    setup(folders(8));
    await dataRows();
    expect(shown(cards())).toHaveLength(8);
    expect(screen.queryByRole("button", { name: /^Ver/ })).not.toBeInTheDocument();
    expect(screen.getAllByRole("grid")).toHaveLength(1);
    expect(screen.queryByRole("heading", { name: "Archivos" })).not.toBeInTheDocument();
  });

  test.each(["cuadricula", "lista"])("sin archivos se ven todas, sin botón (%s)", async (view) => {
    localStorage.setItem("discodrilo:vista-carpetas", view);
    setup(folders(10));
    await dataRows();
    expect(shown(cards())).toHaveLength(10);
    expect(screen.queryByRole("button", { name: /^Ver/ })).not.toBeInTheDocument();
  });

  test("sin carpetas, solo la tabla, sin encabezados", async () => {
    setup(FILES);
    await dataRows();
    expect(screen.getByRole("grid", { name: "Contenido de peliculas" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 2 })).not.toBeInTheDocument();
  });

  test("en Lista también se despliegan, siguiendo por la primera que aparece", async () => {
    localStorage.setItem("discodrilo:vista-carpetas", "lista");
    setup();
    await dataRows();
    fireEvent.click(expander());
    expect(shown(cards())).toHaveLength(10);
    await expectFocus("C09");
    fireEvent.click(expander("Ver menos"));
    expect(shown(cards())).toHaveLength(8);
  });

  test("cada carpeta empieza plegada", async () => {
    setup(ROOT, {
      "GET /shares/s1/entries": (_init, url) =>
        page(
          url.searchParams.get("path") === "C09"
            ? ROOT.map((entry) => ({ ...entry, path: `C09/${entry.path}` }))
            : ROOT,
        ),
    });
    await dataRows();
    fireEvent.click(expander());
    fireEvent.doubleClick(await row("C09"));
    await screen.findByRole("grid", { name: "Carpetas de C09" });
    expect(expander()).toHaveAttribute("aria-expanded", "false");
    await expectFocus("C01");
  });
});

describe("Explorador › abrir por el nombre (ADR 0027 §142)", () => {
  const name = async (entry: string) => within(await row(entry)).getByText(entry);
  const location = () => screen.getByTestId("location").textContent;
  const INSIDE: Routes = {
    "GET /shares/s1/entries": (_init, url) =>
      page(url.searchParams.get("path") ? [dir("C01/Dentro"), file("C01/a.pdf")] : ROOT),
  };

  test.each(["cuadricula", "lista"])("en %s, un clic en el nombre abre la carpeta", async (view) => {
    localStorage.setItem("discodrilo:vista-carpetas", view);
    setup(ROOT, INSIDE);
    fireEvent.click(await name("C01"), { detail: 1 });
    await waitFor(() => expect(location()).toBe("/s/s1/C01"));
  });

  test("en un archivo abre el visor y no cambia la selección", async () => {
    setup();
    fireEvent.click(await row("C03"));
    fireEvent.click(await name("informe.pdf"), { detail: 1 });
    expect(location()).toBe("/s/s1/?ver=informe.pdf");
    expect(selected()).toEqual(["C03"]);
  });

  test("con Ctrl o Mayús, el nombre selecciona", async () => {
    setup();
    fireEvent.click(await name("C01"), { ctrlKey: true });
    fireEvent.click(await name("C03"), { shiftKey: true });
    expect(selected()).toEqual(["C01", "C02", "C03"]);
    expect(location()).toBe("/s/s1/");
  });

  test("lo que no se puede abrir no invita a pulsarlo", async () => {
    setup([file("roto.pdf", { kind: "other", symlink: true, disabled: true }), file("bien.pdf")]);
    expect(await name("bien.pdf")).toHaveAttribute("data-entry-name");
    expect(await name("roto.pdf")).not.toHaveAttribute("data-entry-name");
    fireEvent.click(await name("roto.pdf"));
    expect(location()).toBe("/s/s1/");
  });

  test("el segundo clic de un doble clic en el nombre no toca lo que aparece debajo", async () => {
    setup(ROOT, INSIDE);
    fireEvent.click(await name("C01"), { detail: 1 });
    await screen.findByText("Dentro");
    const inside = await name("Dentro");
    fireEvent.click(inside, { detail: 2 });
    fireEvent.doubleClick(inside, { detail: 2 });
    expect(location()).toBe("/s/s1/C01");
    expect(await row("Dentro")).toHaveAttribute("aria-selected", "false");
    // El siguiente ya cuenta.
    fireEvent.click(await row("Dentro"), { detail: 1 });
    expect(await row("Dentro")).toHaveAttribute("aria-selected", "true");
  });

  test("fuera del nombre, el doble clic selecciona y abre", async () => {
    setup(ROOT, INSIDE);
    const card = await row("C01");
    fireEvent.click(card, { detail: 1 });
    expect(selected()).toEqual(["C01"]);
    fireEvent.click(card, { detail: 2 });
    fireEvent.doubleClick(card, { detail: 2 });
    await waitFor(() => expect(location()).toBe("/s/s1/C01"));
  });
});

describe("Explorador › selección en tarjetas", () => {
  test("la marca sustituye al icono; clic, Ctrl+clic y rango hasta la tabla", async () => {
    setup();
    const first = await row("C01");
    expect(first.querySelector("[data-icon='selected']")).toBeNull();
    fireEvent.click(first);
    expect(first).toHaveAttribute("aria-selected", "true");
    expect(first).toHaveClass("border-accent", "bg-selection");
    expect(first.querySelectorAll("[data-icon]")).toHaveLength(1);
    expect(first.querySelector("[data-icon='selected']")).not.toBeNull();

    fireEvent.click(await row("C03"), { ctrlKey: true });
    expect(selected()).toEqual(["C01", "C03"]);

    // El rango no toca las carpetas plegadas.
    fireEvent.click(await row("C07"));
    fireEvent.click(await row("informe.pdf"), { shiftKey: true });
    expect(selected()).toEqual(["C07", "C08", "informe.pdf"]);
    expect(screen.getByText("3 seleccionados")).toBeInTheDocument();
    expect(expander()).toHaveAttribute("aria-expanded", "false");
  });

  test("en Lista, las carpetas llevan la marca y no tienen casilla; los archivos sí", async () => {
    localStorage.setItem("discodrilo:vista-carpetas", "lista");
    setup();
    const folder = await row("C01");
    expect(within(folder).queryByRole("checkbox")).not.toBeInTheDocument();
    fireEvent.click(within(folder).getAllByRole("gridcell")[0]!);
    expect(folder).toHaveAttribute("aria-selected", "true");
    expect(folder.querySelector("[data-icon='selected']")).not.toBeNull();
    expect(within(await row("informe.pdf")).getByRole("checkbox")).toBeInTheDocument();
  });

  test("flechas por líneas y columnas, paso a la tabla y vuelta", async () => {
    setup();
    const first = await row("C01");
    act(() => first.focus());
    press("ArrowRight");
    await expectFocus("C02");
    expect(selected()).toEqual(["C02"]);
    press("ArrowDown");
    await expectFocus("C06");
    press("ArrowDown", { shiftKey: true });
    await expectFocus("informe.pdf");
    expect(selected()).toEqual(["C06", "C07", "C08", "informe.pdf"]);
    // Una parada de tabulador por zona.
    const stops = (await dataRows()).filter((item) => item.tabIndex === 0);
    expect(entryNames(stops)).toEqual(["C06", "informe.pdf"]);
    press("ArrowUp");
    await expectFocus("C05");
    press("End");
    await expectFocus("notas.txt");
    press("Home");
    await expectFocus("C01");
    expect(selected()).toEqual(["C01"]);
    press(" ");
    expect(selected()).toEqual([]);
  });

  test("en Lista, las flechas pasan de la tabla de carpetas a la de archivos y vuelven", async () => {
    localStorage.setItem("discodrilo:vista-carpetas", "lista");
    setup();
    const last = await row("C08");
    act(() => last.focus());
    // Una columna: a los lados no hay nada.
    press("ArrowRight");
    expect(last).toHaveFocus();
    press("ArrowDown");
    await expectFocus("informe.pdf");
    press("ArrowUp", { shiftKey: true });
    await expectFocus("C08");
    expect(selected()).toEqual(["C08", "informe.pdf"]);
    press("End");
    await expectFocus("notas.txt");
    press("Home");
    await expectFocus("C01");
  });

  test("Ctrl+A despliega para que se vea lo seleccionado; plegar quita lo que oculta", async () => {
    setup();
    const first = await row("C01");
    act(() => first.focus());
    press("a", { ctrlKey: true });
    expect(screen.getByText("12 seleccionados")).toBeInTheDocument();
    expect(shown(cards())).toHaveLength(10);
    fireEvent.click(expander("Ver menos"));
    expect(screen.getByText("10 seleccionados")).toBeInTheDocument();
    expect(shown(cards())).toHaveLength(8);
  });

  test("F2 y Supr actúan sobre la tarjeta enfocada, que recupera el foco", async () => {
    const { calls } = setup();
    const card = await row("C02");
    act(() => card.focus());
    press("F2");
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Renombrar");
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancelar" }));
    expect(card).toHaveFocus();
    press("Delete");
    expect(trashRequests(calls)).toEqual([["C02"]]);
  });

  test("clic derecho: el menú del elemento en la tarjeta y el de la carpeta en un hueco", async () => {
    setup();
    const card = await row("C02");
    fireEvent.contextMenu(card);
    expect(screen.getByRole("menu")).toHaveAccessibleName("Acciones de C02");
    expect(selected()).toEqual(["C02"]);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(card).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: "Quitar selección" }));
    fireEvent.contextMenu(cards());
    expect(screen.getByRole("menu")).toHaveAccessibleName("Acciones de la carpeta peliculas");
    fireEvent.click(screen.getByRole("menuitem", { name: "Seleccionar todo" }));
    expect(screen.getByText("12 seleccionados")).toBeInTheDocument();
    expect(await row("C02")).toHaveFocus();
  });
});

describe("Explorador › llegar a una carpeta plegada", () => {
  test("al volver de ella se despliega y se enfoca, sin seleccionarla", async () => {
    setup(
      ROOT,
      {
        "GET /shares/s1/entries": (_init, url) =>
          page(url.searchParams.get("path") === "C10" ? [file("C10/a.txt")] : ROOT),
      },
      "/s/s1/C10",
    );
    await row("a.txt");
    const nav = screen.getByRole("navigation", { name: "Ruta" });
    fireEvent.click(within(nav).getByRole("link", { name: "peliculas" }));
    await screen.findByRole("grid", { name: "Carpetas de peliculas" });
    await expectFocus("C10");
    expect(selected()).toEqual([]);
  });

  test("al crearla se despliega y se enfoca", async () => {
    let created = false;
    setup(ROOT, {
      "GET /shares/s1/entries": () => page(created ? [...ROOT, dir("Nueva")] : ROOT),
      "POST /shares/s1/folders": () => {
        created = true;
        return { status: 201, body: dir("Nueva") };
      },
    });
    await dataRows();
    fireEvent.click(screen.getByRole("button", { name: "Nueva carpeta" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Nueva" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Crear" }));
    await expectFocus("Nueva");
    expect(await row("Nueva")).toHaveAttribute("aria-selected", "true");
  });
});

describe("Explorador › orden", () => {
  const button = () => screen.getByRole("button", { name: /^Orden: / });
  const options = () =>
    within(screen.getByRole("menu", { name: "Orden" }))
      .getAllByRole("menuitemradio")
      .map((item) => item.textContent);
  const asked = (calls: { path: string; params: Record<string, string> }[]) => {
    const { sort, order } = calls.filter((call) => call.path.endsWith("/entries")).at(-1)!.params;
    return `${sort} ${order}`;
  };

  test("un solo botón fija la clave y el sentido, y se maneja con el teclado", async () => {
    const { calls } = setup();
    await dataRows();
    expect(button()).toHaveTextContent("Nombre: A–Z");
    button().focus();
    press("ArrowDown");
    expect(options()).toEqual([
      "Nombre: A–Z",
      "Nombre: Z–A",
      "Fecha: reciente a antiguo",
      "Fecha: antiguo a reciente",
      "Tamaño: mayor a menor",
      "Tamaño: menor a mayor",
      "Tipo",
    ]);
    expect(screen.getByRole("menuitemradio", { checked: true })).toHaveFocus();
    press("Escape");
    expect(button()).toHaveFocus();

    fireEvent.click(button());
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Fecha: reciente a antiguo" }));
    await waitFor(() => expect(asked(calls)).toBe("modified desc"));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(button()).toHaveFocus();
    expect(button()).toHaveTextContent("Fecha: reciente a antiguo");
  });

  test("dice también el orden elegido en una cabecera", async () => {
    setup();
    await dataRows();
    const kind = () => within(table()).getByRole("button", { name: /Tipo/ });
    fireEvent.click(kind());
    await waitFor(() => expect(button()).toHaveTextContent(/Tipo$/));
    fireEvent.click(kind());
    await waitFor(() => expect(button()).toHaveTextContent("Tipo, al revés"));
  });

  test("solo con carpetas no ofrece tamaño ni tipo", async () => {
    setup(folders(3));
    await dataRows();
    fireEvent.click(button());
    expect(options()).toHaveLength(4);
  });
});

describe("Explorador › páginas con las carpetas plegadas", () => {
  const counts = { total: 14, folders: 12 };
  const pages = (calls: { path: string }[]) =>
    calls.filter((call) => call.path.endsWith("/entries")).length;

  test("se piden páginas hasta que llegan archivos", async () => {
    const all = folders(12);
    const { calls } = setup([], {
      "GET /shares/s1/entries": (_init, url) => {
        const cursor = url.searchParams.get("cursor");
        if (cursor === "c1") return page(all.slice(5, 10), { ...counts, next_cursor: "c2" });
        if (cursor === "c2") return page([...all.slice(10), ...FILES], counts);
        return page(all.slice(0, 5), { ...counts, next_cursor: "c1" });
      },
    });
    await waitFor(() => expect(shown(table())).toEqual(["informe.pdf", "notas.txt"]));
    expect(shown(cards())).toHaveLength(8);
    expect(expander("Ver las 12 carpetas")).toBeInTheDocument();
    expect(pages(calls)).toBe(3);
    expect(screen.queryByText("Cargando más elementos…")).not.toBeInTheDocument();
  });

  test("en Lista también se piden hasta que llegan archivos", async () => {
    localStorage.setItem("discodrilo:vista-carpetas", "lista");
    const all = folders(12);
    const { calls } = setup([], {
      "GET /shares/s1/entries": (_init, url) =>
        url.searchParams.get("cursor") === "c1"
          ? page([...all.slice(5), ...FILES], counts)
          : page(all.slice(0, 5), { ...counts, next_cursor: "c1" }),
    });
    await waitFor(() => expect(shown(table())).toEqual(["informe.pdf", "notas.txt"]));
    expect(cards()).toHaveAttribute("aria-rowcount", "13");
    expect(table()).toHaveAttribute("aria-rowcount", "3");
    expect(pages(calls)).toBe(2);
  });

  test("sin archivos, las de la página siguiente también se ven", async () => {
    const all = folders(12);
    const only = { total: 12, folders: 12 };
    const { calls } = setup([], {
      "GET /shares/s1/entries": (_init, url) =>
        url.searchParams.get("cursor") === "c1"
          ? page(all.slice(5), only)
          : page(all.slice(0, 5), { ...only, next_cursor: "c1" }),
    });
    await waitFor(() => expect(within(cards()).getAllByRole("row")).toHaveLength(12));
    expect(pages(calls)).toBe(2);
    expect(screen.queryByRole("heading", { name: "Archivos" })).not.toBeInTheDocument();
  });

  test("si una página falla se avisa y no se repite hasta pulsar «Reintentar»", async () => {
    let failing = true;
    const { calls } = setup([], {
      "GET /shares/s1/entries": (_init, url) => {
        if (!url.searchParams.get("cursor")) {
          return page(folders(12), { ...counts, next_cursor: "c1" });
        }
        return failing ? apiError(403, "FORBIDDEN", "Sin acceso.") : page(FILES, counts);
      },
    });
    expect(await screen.findByText(/No se pudieron cargar más elementos/)).toBeInTheDocument();
    const before = pages(calls);
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(pages(calls)).toBe(before);
    expect(screen.queryByText("Cargando más elementos…")).not.toBeInTheDocument();

    failing = false;
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    await waitFor(() => expect(shown(table())).toEqual(["informe.pdf", "notas.txt"]));
  });

  test("con miles desplegadas solo se pintan las que se ven", async () => {
    setup([...folders(3000), ...FILES]);
    await dataRows();
    fireEvent.click(expander("Ver las 3000 carpetas"));
    const painted = within(cards()).getAllByRole("row").length;
    expect(painted).toBeGreaterThan(8);
    expect(painted).toBeLessThan(200);
  });
});

describe("Explorador › columnas de las tablas", () => {
  const headers = (grid: HTMLElement) =>
    within(grid)
      .getAllByRole("columnheader")
      .map((header) => header.textContent);

  test("en Lista, la de carpetas solo tiene nombre y fecha, sin casillas", async () => {
    localStorage.setItem("discodrilo:vista-carpetas", "lista");
    setup();
    const first = await row("C01");
    expect(headers(cards())).toEqual(["Nombre", "Modificado"]);
    expect(cards()).toHaveAttribute("aria-colcount", "2");
    expect(within(first).getAllByRole("gridcell")).toHaveLength(2);
    expect(within(cards()).queryByRole("checkbox")).toBeNull();
    expect(headers(table())).toEqual(["", "Nombre", "Tipo", "Tamaño", "Modificado"]);
    expect(within(table()).getAllByRole("checkbox")).toHaveLength(3);
    // Se siguen pudiendo seleccionar.
    fireEvent.click(first);
    expect(first).toHaveAttribute("aria-selected", "true");
  });

  test("en Lista, ordenar desde cualquiera de las dos vale para ambas", async () => {
    localStorage.setItem("discodrilo:vista-carpetas", "lista");
    const { calls } = setup();
    await dataRows();
    const modified = (grid: HTMLElement) =>
      within(grid).getByRole("columnheader", { name: "Modificado" });
    fireEvent.click(within(modified(cards())).getByRole("button"));
    await waitFor(() =>
      expect(calls.filter((call) => call.path.endsWith("/entries")).at(-1)?.params.sort).toBe(
        "modified",
      ),
    );
    expect(modified(cards())).toHaveAttribute("aria-sort", "ascending");
    expect(modified(table())).toHaveAttribute("aria-sort", "ascending");
  });

  test("el nombre entero queda en `title`; «Tipo» se oculta si no cabe", async () => {
    setup();
    const file = await row("informe.pdf");
    expect(within(file).getByText("informe.pdf")).toHaveAttribute("title", "informe.pdf");
    const kind = "@max-[41rem]:hidden";
    const header = within(table()).getByRole("columnheader", { name: "Tipo" });
    expect(header).toHaveClass(kind);
    expect(within(table()).getByRole("columnheader", { name: "Nombre" })).not.toHaveClass(kind);
    expect(within(file).getByText("PDF").closest("[role=gridcell]")).toHaveClass(kind);
  });

  test("cada tabla lleva su borde inferior; sin carpetas ya lo da la caja", async () => {
    const first = setup();
    await dataRows();
    expect(screen.getByTestId("borde-tabla")).toHaveAttribute("aria-hidden", "true");
    first.unmount();
    localStorage.setItem("discodrilo:vista-carpetas", "lista");
    const second = setup();
    await dataRows();
    expect(screen.getAllByTestId("borde-tabla")).toHaveLength(2);
    second.unmount();
    setup(FILES);
    await dataRows();
    expect(screen.queryByTestId("borde-tabla")).toBeNull();
  });
});

describe("Explorador › un disco compartido", () => {
  test("lleva su icono en las migas y en «Mover»", async () => {
    setup(ROOT, {
      "GET /shares": { body: { shares: [share("s1", "peliculas", { kind: "disk" })] } },
    });
    fireEvent.click(await row("C01"));
    const link = within(screen.getByRole("navigation", { name: "Ruta" })).getByRole("link", {
      name: "peliculas",
    });
    expect(link.querySelector("[data-icon='disk']")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Mover" }));
    const root = within(screen.getByRole("dialog")).getByRole("button", { name: "peliculas" });
    expect(root.querySelector("[data-icon='disk']")).not.toBeNull();
  });
});

describe("Explorador › tarjetas en móvil", () => {
  stubCompactScreen();

  test("en Lista, las carpetas no tienen hueco para la casilla", async () => {
    localStorage.setItem("discodrilo:vista-carpetas", "lista");
    setup(folders(2));
    // Nombre y «⋯».
    expect(within(await row("C01")).getAllByRole("gridcell")).toHaveLength(2);
    expect(cards()).toHaveAttribute("aria-colcount", "2");
    // Las filas no se salen de las esquinas redondeadas.
    expect(cards().parentElement).toHaveClass("overflow-clip");
  });

  test("se ven 4, con su botón «⋯»; un toque abre", async () => {
    setup();
    const card = await row("C01");
    expect(shown(cards())).toEqual(["C01", "C02", "C03", "C04"]);
    expect(within(card).getByRole("button", { name: "Acciones de C01" })).toBeInTheDocument();
    fireEvent.click(card);
    expect(await screen.findByRole("grid", { name: "Carpetas de C01" })).toBeInTheDocument();
  });

  test("«Seleccionar» en el menú empieza la selección; después, cada toque añade o quita", async () => {
    setup();
    const menuOf = async (name: string) =>
      fireEvent.click(
        within(await row(name)).getByRole("button", { name: `Acciones de ${name}` }),
      );
    await menuOf("C01");
    fireEvent.click(screen.getByRole("menuitem", { name: "Seleccionar" }));
    expect(selected()).toEqual(["C01"]);
    fireEvent.click(await row("C02"));
    fireEvent.click(await row("informe.pdf"));
    expect(selected()).toEqual(["C01", "C02", "informe.pdf"]);
    fireEvent.click(await row("C02"));
    expect(selected()).toEqual(["C01", "informe.pdf"]);

    await menuOf("C01");
    fireEvent.click(screen.getByRole("menuitem", { name: "Quitar de la selección" }));
    expect(selected()).toEqual(["informe.pdf"]);
  });

  test("la pulsación larga selecciona la tarjeta sin abrirla", async () => {
    setup();
    const card = await row("C01");
    vi.useFakeTimers();
    try {
      fireEvent.pointerDown(card, { button: 0, clientX: 5, clientY: 5 });
      act(() => vi.advanceTimersByTime(500));
      fireEvent.pointerUp(card);
      fireEvent.click(card);
    } finally {
      vi.useRealTimers();
    }
    expect(selected()).toEqual(["C01"]);
    expect(cards()).toBeInTheDocument();
  });
});
