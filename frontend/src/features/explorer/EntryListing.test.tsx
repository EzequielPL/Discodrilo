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

  test("empieza en Cuadrícula; Lista deja una sola tabla y se recuerda", async () => {
    const { unmount } = setup();
    await dataRows();
    expect(option("Cuadrícula")).toBeChecked();
    // No solo color: la elegida lleva además una marca.
    expect(screen.getByTitle("Cuadrícula").querySelectorAll("svg")).toHaveLength(2);
    expect(screen.getByTitle("Lista").querySelectorAll("svg")).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 2, name: "Carpetas" })).toBeVisible();
    expect(screen.getByRole("heading", { level: 2, name: "Archivos" })).toBeVisible();

    fireEvent.click(option("Lista"));
    const grid = screen.getByRole("grid", { name: "Contenido de peliculas" });
    expect(grid).toHaveAttribute("aria-rowcount", "13");
    await waitFor(() => expect(shown(grid)).toEqual(ROOT.map((entry) => entry.name)));
    expect(screen.queryByRole("heading", { level: 2 })).not.toBeInTheDocument();
    unmount();

    setup();
    await dataRows();
    expect(option("Lista")).toBeChecked();
    expect(screen.getAllByRole("grid")).toHaveLength(1);
  });

  test("con selección cede el sitio a sus acciones", async () => {
    setup();
    fireEvent.click(await row("C01"));
    expect(screen.queryByRole("radiogroup", { name: "Vista" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Quitar selección" }));
    expect(screen.getByRole("radiogroup", { name: "Vista" })).toBeInTheDocument();
    expect(await row("C01")).toHaveFocus();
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

  test("sin carpetas, solo la tabla, sin encabezados", async () => {
    setup(FILES);
    await dataRows();
    expect(screen.getByRole("grid", { name: "Contenido de peliculas" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 2 })).not.toBeInTheDocument();
  });

  test("solo con carpetas hay un selector de orden también en escritorio", async () => {
    const { calls } = setup(folders(3));
    await dataRows();
    fireEvent.change(screen.getByLabelText("Ordenar por"), { target: { value: "modified" } });
    await waitFor(() =>
      expect(calls.filter((call) => call.path.endsWith("/entries")).at(-1)?.params.sort).toBe(
        "modified",
      ),
    );
  });

  test("con la tabla a la vista no hay selector: ordenan sus cabeceras", async () => {
    setup();
    await dataRows();
    expect(screen.queryByLabelText("Ordenar por")).not.toBeInTheDocument();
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
    setup();
    const card = await row("C02");
    act(() => card.focus());
    press("F2");
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Renombrar");
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancelar" }));
    expect(card).toHaveFocus();
    press("Delete");
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Eliminar «C02»");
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
