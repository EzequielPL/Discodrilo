import { fireEvent, screen, within } from "@testing-library/react";
import {
  dataRows,
  dir,
  file,
  page,
  row,
  SHARES,
  sizeVirtualizer,
  stubCompactScreen,
} from "../../../tests/explorer";
import { mockApi, renderApp, userMe } from "../../../tests/utils";

sizeVirtualizer();

const ROOT = [
  dir("Documentos"),
  file("informe.pdf"),
  file("notas.txt"),
  file("roto.lnk", { symlink: true, disabled: true }),
];

function setup(route = "/s/s1/", entries = ROOT) {
  mockApi({
    "GET /me": { body: userMe },
    "GET /shares": { body: SHARES },
    [`GET /shares/${route.split("/")[2]}/entries`]: page(entries),
  });
  return renderApp(route);
}

function menu() {
  return screen.getByRole("menu");
}

/** Nombre de cada opción y, entre corchetes, su atajo (aria-keyshortcuts). */
function itemNames() {
  return within(menu())
    .getAllByRole("menuitem")
    .map((item) => {
      const keys = item.getAttribute("aria-keyshortcuts");
      const label = item.querySelector("span")?.textContent;
      return keys ? `${label} [${keys}]` : label;
    });
}

describe("Explorador › menú contextual", () => {
  test("clic derecho: selecciona la fila y ofrece sus acciones agrupadas", async () => {
    setup();
    const notas = await row("notas.txt");
    fireEvent.click(await row("informe.pdf"));

    expect(fireEvent.contextMenu(notas, { clientX: 0, clientY: 0 })).toBe(false);
    expect(menu()).toHaveAccessibleName("Acciones de notas.txt");
    expect(itemNames()).toEqual([
      "Abrir [Enter]",
      "Descargar",
      "Renombrar [F2]",
      "Mover a…",
      "Eliminar [Delete]",
    ]);
    expect(within(menu()).getAllByRole("separator")).toHaveLength(2);
    // La fila pulsada pasa a ser la única seleccionada.
    expect(notas).toHaveAttribute("aria-selected", "true");
    expect(await row("informe.pdf")).toHaveAttribute("aria-selected", "false");

    const items = within(menu()).getAllByRole("menuitem");
    expect(items[0]).toHaveFocus();
    fireEvent.keyDown(menu(), { key: "ArrowUp" });
    expect(items.at(-1)).toHaveFocus();
    fireEvent.keyDown(menu(), { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(notas).toHaveFocus();
  });

  test("sobre una selección múltiple actúa sobre toda ella", async () => {
    setup();
    fireEvent.click(await row("informe.pdf"));
    fireEvent.click(await row("notas.txt"), { ctrlKey: true });

    fireEvent.contextMenu(await row("notas.txt"));
    expect(menu()).toHaveAccessibleName("Acciones de 2 elementos");
    expect(menu()).toHaveTextContent("2 elementos seleccionados");
    expect(itemNames()).toEqual(["Descargar", "Mover a…", "Eliminar [Delete]"]);

    fireEvent.click(within(menu()).getByRole("menuitem", { name: "Eliminar" }));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    const list = within(screen.getByRole("dialog")).getByRole("list", {
      name: "Elementos que se eliminarán",
    });
    expect(within(list).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "informe.pdf",
      "notas.txt",
    ]);
  });

  test("Mayús+F10 y la tecla Menú lo abren en la fila enfocada; Renombrar devuelve el foco", async () => {
    setup();
    const informe = await row("informe.pdf");
    informe.focus();
    fireEvent.keyDown(informe, { key: "F10", shiftKey: true });
    expect(menu()).toHaveAccessibleName("Acciones de informe.pdf");
    fireEvent.keyDown(menu(), { key: "Tab" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(informe).toHaveFocus();

    fireEvent.keyDown(informe, { key: "ContextMenu" });
    fireEvent.click(within(menu()).getByRole("menuitem", { name: "Renombrar" }));
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Renombrar");
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancelar" }));
    expect(informe).toHaveFocus();
  });

  test("un clic fuera lo cierra sin mover el foco", async () => {
    setup();
    fireEvent.contextMenu(await row("notas.txt"));
    const heading = screen.getByRole("heading", { level: 1 });
    fireEvent.pointerDown(heading);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  test("un desplazamiento que no mueve la fila no lo cierra; si la mueve, sí", async () => {
    setup();
    const notas = await row("notas.txt");
    fireEvent.contextMenu(notas);
    fireEvent.scroll(window);
    expect(screen.getByRole("menu")).toBeInTheDocument();
    vi.spyOn(notas, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 120, 800, 48));
    fireEvent.scroll(window);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  test("con permiso ver solo ofrece abrir y descargar", async () => {
    setup("/s/s2/", [dir("Planos"), file("a.pdf")]);
    fireEvent.contextMenu(await row("Planos"));
    expect(itemNames()).toEqual(["Abrir [Enter]", "Descargar"]);
    expect(screen.queryByRole("separator")).not.toBeInTheDocument();
  });

  test("un enlace no disponible no tiene menú", async () => {
    setup();
    const roto = await row("roto.lnk");
    fireEvent.contextMenu(roto);
    fireEvent.keyDown(roto, { key: "ContextMenu" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});

describe("Explorador › menú contextual de la cabecera (ADR 0027 §94)", () => {
  function sortButton() {
    return screen.getByRole("button", { name: "Nombre" });
  }

  test("con selección actúa sobre toda ella y Escape devuelve el foco al botón", async () => {
    setup();
    await dataRows();
    fireEvent.click(screen.getByRole("checkbox", { name: "Seleccionar todos los archivos" }));
    fireEvent.click(await row("Documentos"), { ctrlKey: true });
    expect(fireEvent.contextMenu(sortButton())).toBe(false);
    expect(menu()).toHaveAccessibleName("Acciones de 3 elementos");
    expect(itemNames()).toEqual(["Descargar", "Mover a…", "Eliminar [Delete]"]);
    fireEvent.keyDown(menu(), { key: "Escape" });
    expect(sortButton()).toHaveFocus();

    fireEvent.contextMenu(sortButton());
    fireEvent.click(within(menu()).getByRole("menuitem", { name: "Eliminar" }));
    const list = within(screen.getByRole("dialog")).getByRole("list", {
      name: "Elementos que se eliminarán",
    });
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
  });

  test("sin selección es el de la carpeta: Seleccionar todo deja el foco en las filas", async () => {
    setup();
    const documentos = await row("Documentos");
    fireEvent.contextMenu(screen.getByRole("columnheader", { name: "Tipo" }));
    expect(menu()).toHaveAccessibleName("Acciones de la carpeta peliculas");
    expect(itemNames()).toEqual([
      "Seleccionar todo [Control+A]",
      "Nueva carpeta",
      "Descargar carpeta",
    ]);
    fireEvent.click(within(menu()).getByRole("menuitem", { name: "Seleccionar todo" }));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(documentos).toHaveFocus();
    expect(documentos).toHaveAttribute("aria-selected", "true");
    expect(await row("notas.txt")).toHaveAttribute("aria-selected", "true");
    expect(await row("roto.lnk")).not.toHaveAttribute("aria-selected");
  });

  test("Nueva carpeta abre su diálogo", async () => {
    setup();
    await dataRows();
    fireEvent.contextMenu(sortButton());
    fireEvent.click(within(menu()).getByRole("menuitem", { name: "Nueva carpeta" }));
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Nueva carpeta");
  });

  test("con permiso ver no ofrece Nueva carpeta", async () => {
    setup("/s/s2/", [dir("Planos"), file("a.pdf")]);
    await dataRows();
    fireEvent.contextMenu(sortButton());
    expect(itemNames()).toEqual(["Seleccionar todo [Control+A]", "Descargar carpeta"]);
  });

  test("en una carpeta vacía, que no tiene cabecera, ofrece Nueva carpeta", async () => {
    setup("/s/s1/", []);
    const empty = await screen.findByTestId("carpeta-vacia");
    expect(fireEvent.contextMenu(empty)).toBe(false);
    expect(itemNames()).toEqual(["Nueva carpeta"]);
    fireEvent.keyDown(menu(), { key: "Escape" });
    expect(screen.getByRole("heading", { name: "Esta carpeta está vacía" })).toHaveFocus();
  });
});

describe("Explorador › menú contextual en móvil", () => {
  stubCompactScreen();

  test("no hay menú contextual: el clic derecho o la pulsación larga no lo abren", async () => {
    setup();
    await dataRows();
    expect(fireEvent.contextMenu(await row("notas.txt"))).toBe(false);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});
