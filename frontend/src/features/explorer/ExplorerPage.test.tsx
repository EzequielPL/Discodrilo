import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { formatDate } from "@/lib/format";
import type { Entry, SearchResult } from "@/types/api";
import {
  captureDownloads,
  dataRows,
  dir,
  file,
  MODIFIED,
  page,
  row,
  SHARES,
  sizeVirtualizer,
  toasts,
  trashRequests,
} from "../../../tests/explorer";
import { apiError, mockApi, renderApp, userMe, type MockReply } from "../../../tests/utils";

sizeVirtualizer();
// La vista elegida se guarda en el navegador: cada prueba empieza en Cuadrícula.
beforeEach(() => localStorage.clear());

/** Vista de lista: las carpetas en su propia tabla, sobre la de archivos. */
function listView() {
  localStorage.setItem("discodrilo:vista-carpetas", "lista");
}

function broken(path: string): Entry {
  return file(path, { kind: "other", size: null, modified: null, mime: null, symlink: true, disabled: true });
}

const ROOT = [
  dir("Documentos"),
  dir("Fotos"),
  file("informe.pdf"),
  file("notas.txt", { size: 2048, mime: "text/plain" }),
  broken("enlace-roto"),
];

function setup(routes: Parameters<typeof mockApi>[0] = {}, route = "/s/s1/") {
  const mock = mockApi({
    "GET /me": { body: userMe },
    "GET /shares": { body: SHARES },
    "GET /shares/s1/entries": page(ROOT),
    ...routes,
  });
  const view = renderApp(route);
  return { ...mock, ...view };
}

function entryCalls(calls: ReturnType<typeof mockApi>["calls"]) {
  return calls.filter((call) => call.path.endsWith("/entries"));
}

function location() {
  return screen.getByTestId("location").textContent;
}

describe("Explorador › listado", () => {
  test("muestra las entradas en el orden del servidor con tipo, tamaño y fecha", async () => {
    listView();
    const { calls } = setup();
    const rows = await dataRows();
    // Las carpetas no llevan casilla: su nombre es la primera celda.
    const nameOf = (item: HTMLElement, i: number) =>
      within(item).getAllByRole("gridcell")[i < 2 ? 0 : 1]?.textContent;
    expect(rows.map(nameOf)).toEqual([
      "Documentos",
      "Fotos",
      "informe.pdf",
      "notas.txt",
      "enlace-roto",
    ]);
    const [documentos, , informe, notas, roto] = rows;
    expect(within(documentos!).getAllByRole("gridcell")[1]).toHaveTextContent(formatDate(MODIFIED));
    expect(informe).toHaveTextContent("PDF");
    expect(informe).toHaveTextContent("1,5 MB");
    expect(informe).toHaveTextContent(formatDate(MODIFIED));
    expect(notas).toHaveTextContent("Texto");
    expect(notas).toHaveTextContent("2 KB");
    expect(roto).toHaveTextContent("Enlace no disponible");

    // En la raíz, el título es el nombre del share, con el recuento debajo.
    expect(screen.getByRole("heading", { level: 1, name: "peliculas" })).toBeInTheDocument();
    expect(screen.getByText("5 elementos")).toBeInTheDocument();
    expect(screen.getByTitle("Permiso: Editar")).toHaveTextContent("Edición");
    await waitFor(() => expect(document.title).toBe("peliculas — Discodrilo"));
    expect(entryCalls(calls)[0]?.params).toEqual({ path: "", sort: "name", order: "asc" });
  });

  test("caja de la lista: se ajusta al contenido hasta el alto que queda en la ventana", async () => {
    listView();
    setup();
    const grid = await screen.findByRole("grid", { name: "Archivos de peliculas" });
    const box = grid.closest<HTMLElement>(".overflow-auto")!;
    // Las dos tablas se desplazan juntas.
    expect(box).toContainElement(screen.getByRole("grid", { name: "Carpetas de peliculas" }));
    // jsdom: la caja empieza en 0, así que solo resta el margen inferior (24 px).
    expect(box.style.maxHeight).toBe(`${window.innerHeight - 24}px`);
    expect(box.style.height).toBe("");
  });

  test("carpeta vacía con editar: zona de soltar que rellena el alto, «Subir ▾» y «Nueva carpeta»", async () => {
    setup({ "GET /shares/s1/entries": page([]) });
    expect(await screen.findByRole("heading", { name: "Esta carpeta está vacía" })).toBeInTheDocument();
    expect(await screen.findByText("0 elementos")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Descargar carpeta" })).toBeDisabled();

    // Recuadro discontinuo que crece (flex-1) hasta el pie de la ventana.
    const zone = screen.getByTestId("carpeta-vacia");
    expect(zone).toHaveClass("border-2", "border-dashed", "border-line", "rounded-lg", "flex-1");
    expect(zone).toHaveTextContent("Suelta archivos aquí o pulsa Subir");
    expect(zone.querySelector("svg[aria-hidden='true']")).not.toBeNull();

    // «Subir ▾» abre el mismo menú que el botón de la barra.
    const link = within(zone).getByRole("button", { name: "Subir archivos o carpetas" });
    expect(link).toHaveAttribute("aria-haspopup", "menu");
    fireEvent.click(link);
    const menu = screen.getByRole("menu", { name: "Subir" });
    expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Archivos",
      "Carpeta",
    ]);
    fireEvent.keyDown(within(menu).getAllByRole("menuitem")[0]!, { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(link).toHaveFocus();
    // Un solo juego de selectores con test id (el de la barra).
    expect(screen.getAllByTestId("subir-archivos")).toHaveLength(1);

    fireEvent.click(within(zone).getByRole("button", { name: "Nueva carpeta" }));
    expect(screen.getByRole("dialog", { name: "Nueva carpeta" })).toBeInTheDocument();
  });

  test("carpeta vacía sin poder editar: texto neutro, sin zona de soltar ni acciones", async () => {
    setup({ "GET /shares/s2/entries": page([]) }, "/s/s2/");
    expect(await screen.findByText("Esta carpeta está vacía")).toBeInTheDocument();
    expect(screen.getByText("Aquí todavía no hay archivos ni carpetas.")).toBeInTheDocument();
    expect(screen.queryByTestId("carpeta-vacia")).not.toBeInTheDocument();
    expect(screen.queryByText(/Suelta archivos/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Nueva carpeta" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Subir/ })).not.toBeInTheDocument();
  });

  test("cabecera: migas encima y título grande con la insignia de permiso en la misma línea", async () => {
    setup({}, "/s/s1/Documentos");
    const title = await screen.findByRole("heading", { level: 1, name: "Documentos" });
    expect(title).toHaveClass("text-2xl", "font-semibold");
    const line = title.parentElement!;
    expect(await within(line).findByTitle("Permiso: Editar")).toBeInTheDocument();
    const header = line.parentElement!;
    const nav = within(header).getByRole("navigation", { name: "Ruta" });
    // Las migas van antes que el título.
    expect(nav.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test("en escritorio no hay barra superior: solo la lupa, en la línea del título", async () => {
    setup();
    await dataRows();
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    const title = screen.getByRole("heading", { level: 1 });
    expect(title.closest("header")).toContainElement(screen.getByRole("button", { name: "Buscar" }));
    expect(screen.getByRole("main")).toContainElement(title);
  });

  test("migas de pan navegables y ruta con caracteres codificados", async () => {
    const { calls } = setup(
      { "GET /shares/s1/entries": page([file("Documentos/2024 #1/acta.pdf")]) },
      "/s/s1/Documentos/2024%20%231",
    );
    await dataRows();
    expect(entryCalls(calls)[0]?.params.path).toBe("Documentos/2024 #1");
    // El título es la carpeta actual, también en la pestaña; un solo elemento, en singular.
    expect(screen.getByRole("heading", { level: 1, name: "2024 #1" })).toBeInTheDocument();
    expect(await screen.findByText("1 elemento")).toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe("2024 #1 — Discodrilo"));

    const nav = screen.getByRole("navigation", { name: "Ruta" });
    const links = within(nav).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual([
      "Inicio",
      "peliculas",
      "Documentos",
      "2024 #1",
    ]);
    expect(links[3]).toHaveAttribute("aria-current", "page");
    expect(links[2]).toHaveAttribute("title", "Documentos");
    // La flecha, detrás de cada miga menos la última: ninguna línea empieza por ella.
    expect(links.map((link) => link.nextElementSibling?.tagName)).toEqual(["svg", "svg", "svg", undefined]);
    for (const link of links) expect(link.previousElementSibling).toBeNull();

    fireEvent.click(within(nav).getByRole("link", { name: "Documentos" }));
    await waitFor(() => expect(location()).toBe("/s/s1/Documentos"));
    await waitFor(() => expect(entryCalls(calls).at(-1)?.params.path).toBe("Documentos"));

    fireEvent.click(within(nav).getByRole("link", { name: "peliculas" }));
    await waitFor(() => expect(location()).toBe("/s/s1/"));
  });

  test("doble clic en una carpeta navega; en un archivo, abre el visor", async () => {
    const downloads = captureDownloads();
    setup();
    fireEvent.doubleClick(await row("informe.pdf"));
    await waitFor(() => expect(location()).toBe("/s/s1/?ver=informe.pdf"));
    expect(screen.getByRole("dialog", { name: "informe.pdf" })).toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe("informe.pdf — Discodrilo"));
    expect(downloads).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Cerrar visor" }));
    await waitFor(() => expect(location()).toBe("/s/s1/"));
    await waitFor(() => expect(document.title).toBe("peliculas — Discodrilo"));

    fireEvent.doubleClick(await row("Documentos"));
    await waitFor(() => expect(location()).toBe("/s/s1/Documentos"));
  });

  test("ordenar por columna cambia sort y order de la petición", async () => {
    const { calls } = setup();
    await dataRows();
    const sizeHeader = screen.getByRole("columnheader", { name: /Tamaño/ });
    expect(sizeHeader).toHaveAttribute("aria-sort", "none");

    fireEvent.click(within(sizeHeader).getByRole("button"));
    await waitFor(() =>
      expect(entryCalls(calls).at(-1)?.params).toMatchObject({ sort: "size", order: "asc" }),
    );
    expect(sizeHeader).toHaveAttribute("aria-sort", "ascending");

    fireEvent.click(within(sizeHeader).getByRole("button"));
    await waitFor(() =>
      expect(entryCalls(calls).at(-1)?.params).toMatchObject({ sort: "size", order: "desc" }),
    );
    expect(sizeHeader).toHaveAttribute("aria-sort", "descending");

    fireEvent.click(within(screen.getByRole("columnheader", { name: /Tipo/ })).getByRole("button"));
    await waitFor(() =>
      expect(entryCalls(calls).at(-1)?.params).toMatchObject({ sort: "kind", order: "asc" }),
    );
  });

  test("carga la página siguiente con next_cursor", async () => {
    listView();
    const { calls } = setup({
      "GET /shares/s1/entries": (_init, url) =>
        url.searchParams.get("cursor") === "c1"
          ? page([file("zeta.pdf")], { total: 3 })
          : page([dir("Documentos"), file("alfa.pdf")], { next_cursor: "c1", total: 3 }),
    });
    expect(await screen.findByText("zeta.pdf")).toBeInTheDocument();
    const cursors = entryCalls(calls).map((call) => call.params.cursor);
    expect(cursors).toEqual([undefined, "c1"]);
    expect(screen.getByRole("grid", { name: "Archivos de peliculas" })).toHaveAttribute(
      "aria-rowcount",
      "3",
    );
  });
});

describe("Explorador › selección y descargas", () => {
  test("clic, Mayús+clic, Ctrl+clic y seleccionar todo; los deshabilitados no se seleccionan", async () => {
    setup();
    fireEvent.click(await row("Documentos"));
    expect(await row("Documentos")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("1 seleccionado")).toBeInTheDocument();

    fireEvent.click(await row("notas.txt"), { shiftKey: true });
    const selected = (await dataRows()).map((item) => item.getAttribute("aria-selected"));
    expect(selected).toEqual(["true", "true", "true", "true", null]);
    expect(screen.getByText("4 seleccionados")).toBeInTheDocument();

    fireEvent.click(await row("Fotos"), { ctrlKey: true });
    expect(await row("Fotos")).toHaveAttribute("aria-selected", "false");

    const roto = await row("enlace-roto");
    expect(roto).toHaveAttribute("aria-disabled", "true");
    expect(roto).toHaveAccessibleDescription("Enlace no disponible");
    expect(within(roto).getByRole("checkbox")).toBeDisabled();
    fireEvent.click(roto);
    expect(roto).not.toHaveAttribute("aria-selected");

    fireEvent.click(screen.getByRole("checkbox", { name: "Seleccionar todos los archivos" }));
    // La casilla de la cabecera es solo de los archivos: las carpetas siguen como estaban.
    expect(screen.getByText("1 seleccionado")).toBeInTheDocument();
    expect(await row("Documentos")).toHaveAttribute("aria-selected", "true");
    fireEvent.click(screen.getByRole("checkbox", { name: "Seleccionar todos los archivos" }));
    expect(screen.getByText("3 seleccionados")).toBeInTheDocument();
  });

  test("con parte sin cargar, la selección dice de cuántos y la casilla queda a medias", async () => {
    const loaded = Array.from({ length: 200 }, (_, i) => file(`f${String(i).padStart(3, "0")}.txt`));
    setup({
      "GET /shares/s1/entries": page(loaded, { next_cursor: "c1", total: 10000 }),
    });
    fireEvent.click(await row("f000.txt"));
    // Uno solo no se confunde con toda la carpeta.
    expect(screen.getByText("1 seleccionado")).toBeInTheDocument();

    const all = screen.getByRole<HTMLInputElement>("checkbox", {
      name: "Seleccionar los archivos cargados",
    });
    fireEvent.click(all);
    expect(screen.getByText("200 de 10.000 seleccionados")).toBeInTheDocument();
    expect(all.checked).toBe(false);
    expect(all.indeterminate).toBe(true);
    fireEvent.click(all);
    expect(screen.queryByText(/seleccionados/)).not.toBeInTheDocument();
    expect(all.indeterminate).toBe(false);

    fireEvent.keyDown(await row("f000.txt"), { key: "a", ctrlKey: true });
    expect(screen.getByText("200 de 10.000 seleccionados")).toBeInTheDocument();
  });

  test("casillas con Mayús seleccionan un rango", async () => {
    setup();
    fireEvent.click(within(await row("informe.pdf")).getByRole("checkbox"));
    fireEvent.click(within(await row("notas.txt")).getByRole("checkbox"), { shiftKey: true });
    expect(screen.getByText("2 seleccionados")).toBeInTheDocument();
    // También desde una carpeta, que no lleva casilla.
    fireEvent.click(await row("Documentos"));
    fireEvent.click(within(await row("informe.pdf")).getByRole("checkbox"), { shiftKey: true });
    expect(screen.getByText("3 seleccionados")).toBeInTheDocument();
  });

  test("teclado: flechas seleccionan la fila destino, Mayús extiende, Ctrl solo mueve el foco", async () => {
    listView();
    setup();
    const [documentos, fotos, informe, notas, roto] = await dataRows();
    const selected = async () =>
      (await dataRows()).map((item) => item.getAttribute("aria-selected"));
    documentos!.focus();

    fireEvent.keyDown(documentos!, { key: "ArrowDown" });
    await waitFor(() => expect(fotos).toHaveFocus());
    expect(fotos).toHaveAttribute("tabindex", "0");
    expect(documentos).toHaveAttribute("tabindex", "-1");
    expect(await selected()).toEqual(["false", "true", "false", "false", null]);

    fireEvent.keyDown(fotos!, { key: "ArrowDown", shiftKey: true });
    await waitFor(() => expect(informe).toHaveFocus());
    expect(await selected()).toEqual(["false", "true", "true", "false", null]);
    expect(screen.getByText("2 seleccionados")).toBeInTheDocument();

    fireEvent.keyDown(informe!, { key: "ArrowDown", ctrlKey: true });
    await waitFor(() => expect(notas).toHaveFocus());
    expect(await selected()).toEqual(["false", "true", "true", "false", null]);

    // Espacio alterna la fila enfocada sin tocar el resto.
    fireEvent.keyDown(notas!, { key: " " });
    expect(await selected()).toEqual(["false", "true", "true", "true", null]);
    fireEvent.keyDown(notas!, { key: " " });
    expect(await selected()).toEqual(["false", "true", "true", "false", null]);

    // Inicio y Fin siguen el mismo modelo; los enlaces rotos no se seleccionan.
    fireEvent.keyDown(notas!, { key: "Home" });
    await waitFor(() => expect(documentos).toHaveFocus());
    expect(await selected()).toEqual(["true", "false", "false", "false", null]);
    fireEvent.keyDown(documentos!, { key: "End", shiftKey: true });
    await waitFor(() => expect(roto).toHaveFocus());
    expect(await selected()).toEqual(["true", "true", "true", "true", null]);
    fireEvent.keyDown(roto!, { key: "ArrowUp" });
    await waitFor(() => expect(notas).toHaveFocus());
    expect(await selected()).toEqual(["false", "false", "false", "true", null]);
    fireEvent.keyDown(notas!, { key: "Escape" });
    expect(await selected()).toEqual(["false", "false", "false", "false", null]);
  });

  test("teclado: Intro abre la carpeta y el foco va a su primera fila; al volver, a la carpeta", async () => {
    setup({
      "GET /shares/s1/entries": (_init, url) =>
        url.searchParams.get("path") === "Fotos"
          ? page([file("Fotos/a.jpg"), file("Fotos/b.jpg")])
          : page(ROOT),
    });
    const fotos = await row("Fotos");
    act(() => fotos.focus());
    fireEvent.keyDown(fotos, { key: "Enter" });
    await waitFor(() => expect(location()).toBe("/s/s1/Fotos"));
    await waitFor(async () => expect(await row("a.jpg")).toHaveFocus());
    // Llegar a una carpeta no selecciona nada.
    expect(await row("a.jpg")).toHaveAttribute("aria-selected", "false");

    const nav = screen.getByRole("navigation", { name: "Ruta" });
    fireEvent.click(within(nav).getByRole("link", { name: "peliculas" }));
    await waitFor(() => expect(location()).toBe("/s/s1/"));
    await waitFor(async () => expect(await row("Fotos")).toHaveFocus());
  });

  test("al entrar en una carpeta vacía el foco va a su aviso", async () => {
    setup({
      "GET /shares/s1/entries": (_init, url) =>
        url.searchParams.get("path") === "Fotos" ? page([]) : page(ROOT),
    });
    fireEvent.doubleClick(await row("Fotos"));
    const heading = await screen.findByRole("heading", { name: "Esta carpeta está vacía" });
    await waitFor(() => expect(heading).toHaveFocus());
  });

  test("Supr actúa sobre la fila a la que se llegó con las flechas", async () => {
    const { calls } = setup();
    const documentos = await row("Documentos");
    documentos.focus();
    fireEvent.keyDown(documentos, { key: "ArrowRight" });
    const fotos = await row("Fotos");
    await waitFor(() => expect(fotos).toHaveFocus());
    fireEvent.keyDown(fotos, { key: "Delete" });
    expect(trashRequests(calls)).toEqual([["Fotos"]]);
  });

  test("descargar un archivo que ya no está: aviso, sin descarga rota, y se actualiza la lista", async () => {
    const downloads = captureDownloads();
    setup({
      "GET /shares/s1/entries": [page(ROOT), page([file("notas.txt")])],
      "HEAD /shares/s1/download": { status: 404 },
    });
    fireEvent.click(await row("informe.pdf"));
    fireEvent.click(screen.getByRole("button", { name: "Descargar" }));
    expect(await toasts("assertive").findByText(/Este archivo ya no está/)).toBeInTheDocument();
    await waitFor(async () => expect(await dataRows()).toHaveLength(1));
    expect(downloads).toEqual([]);
  });

  test("descargar con la sesión caducada lleva a iniciar sesión", async () => {
    const downloads = captureDownloads();
    setup({
      "GET /me": [{ body: userMe }, apiError(401, "UNAUTHENTICATED", "Inicia sesión.")],
      "GET /setup/status": { body: { setup_required: false } },
      "HEAD /shares/s1/download": { status: 401 },
    });
    fireEvent.click(await row("informe.pdf"));
    fireEvent.click(screen.getByRole("button", { name: "Descargar" }));
    await waitFor(() => expect(location()).toMatch(/^\/login/));
    expect(downloads).toEqual([]);
  });

  test("Descargar un solo archivo usa la descarga directa", async () => {
    const downloads = captureDownloads();
    const { calls } = setup();
    // «Descargar» solo existe con selección.
    await dataRows();
    expect(screen.queryByRole("button", { name: "Descargar" })).not.toBeInTheDocument();
    fireEvent.click(await row("informe.pdf"));
    fireEvent.click(screen.getByRole("button", { name: "Descargar" }));
    await waitFor(() =>
      expect(downloads).toEqual(["/api/v1/shares/s1/download?path=informe.pdf"]),
    );
    expect(calls.some((call) => call.method === "POST")).toBe(false);
  });

  test("Descargar una carpeta o varios elementos prepara un ZIP con CSRF", async () => {
    const downloads = captureDownloads();
    const { calls } = setup({
      "POST /shares/s1/archive": {
        status: 201,
        body: { archive_id: "z/9", expires_at: "2026-12-06T10:05:00Z", name: "peliculas.zip" },
      },
    });
    fireEvent.click(await row("Documentos"));
    fireEvent.click(await row("informe.pdf"), { ctrlKey: true });
    fireEvent.click(screen.getByRole("button", { name: "Descargar" }));

    await waitFor(() => expect(downloads).toEqual(["/api/v1/shares/s1/archive/z%2F9"]));
    const post = calls.find((call) => call.method === "POST");
    expect(post?.path).toBe("/shares/s1/archive");
    expect(post?.body).toEqual({ paths: ["Documentos", "informe.pdf"] });
    expect(post?.headers["X-CSRF-Token"]).toBe("csrf-luis");
  });

  test("Descargar una sola carpeta también va por ZIP", async () => {
    const downloads = captureDownloads();
    const { calls } = setup({
      "POST /shares/s1/archive": {
        status: 201,
        body: { archive_id: "a1", expires_at: "2026-12-06T10:05:00Z", name: "Fotos.zip" },
      },
    });
    fireEvent.click(await row("Fotos"));
    fireEvent.click(screen.getByRole("button", { name: "Descargar" }));
    await waitFor(() => expect(downloads).toEqual(["/api/v1/shares/s1/archive/a1"]));
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({ paths: ["Fotos"] });
  });

  test("Descargar carpeta envía la ruta actual y muestra el error del servidor", async () => {
    const downloads = captureDownloads();
    const { calls } = setup(
      {
        "GET /shares/s1/entries": page([file("Documentos/a.pdf")]),
        "POST /shares/s1/archive": apiError(403, "FORBIDDEN", "No tienes permiso."),
      },
      "/s/s1/Documentos",
    );
    await dataRows();
    fireEvent.click(screen.getByRole("button", { name: "Descargar carpeta" }));
    expect(await screen.findByText("No tienes permiso.")).toBeInTheDocument();
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({ paths: ["Documentos"] });
    expect(downloads).toEqual([]);
  });
});

describe("Explorador › permisos", () => {
  test("con permiso editar: Subir es el único primario; las acciones de selección solo aparecen con selección", async () => {
    setup();
    await dataRows();
    const toolbar = screen.getByRole("toolbar", { name: "Acciones" });
    const upload = within(toolbar).getByRole("button", { name: "Subir" });
    expect(upload).toBeEnabled();
    expect(upload).toHaveAttribute("aria-haspopup", "menu");
    expect(upload).toHaveClass("bg-accent");
    expect(within(toolbar).getByRole("button", { name: "Descargar carpeta" })).not.toHaveClass("bg-accent");
    // «Nueva carpeta» es un botón secundario de la barra, tras «Subir» (ADR 0027 §62).
    const newFolder = within(toolbar).getByRole("button", { name: "Nueva carpeta" });
    expect(newFolder).not.toHaveClass("bg-accent");
    expect(within(toolbar).getAllByRole("button").map((button) => button.textContent)).toEqual([
      "Subir",
      "Nueva carpeta",
      "Descargar carpeta",
      "Orden: Nombre: A–Z",
    ]);
    for (const name of ["Descargar", "Renombrar", "Mover", "Eliminar"]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
    expect(screen.queryByRole("group", { name: "Selección" })).not.toBeInTheDocument();

    fireEvent.click(await row("Documentos"));
    const group = within(toolbar).getByRole("group", { name: "Selección" });
    expect(group).toHaveTextContent("1 seleccionado");
    for (const name of ["Descargar", "Renombrar", "Mover", "Eliminar"]) {
      expect(within(group).getByRole("button", { name })).toBeEnabled();
    }
    fireEvent.click(await row("Fotos"), { ctrlKey: true });
    // Renombrar exige un solo elemento: con dos desaparece.
    expect(within(group).queryByRole("button", { name: "Renombrar" })).not.toBeInTheDocument();
    expect(within(group).getByRole("button", { name: "Mover" })).toBeEnabled();
    expect(within(group).getByRole("button", { name: "Descargar" })).not.toHaveClass("bg-accent");
    // Con selección se ocultan las dos de la carpeta: dejan sitio a la barra contextual y
    // solo queda un «Descargar» (ADR 0027 §149).
    expect(within(toolbar).queryByRole("button", { name: "Nueva carpeta" })).not.toBeInTheDocument();
    expect(within(toolbar).queryByRole("button", { name: "Descargar carpeta" })).not.toBeInTheDocument();

    // Quitar selección: la barra contextual desaparece y el foco vuelve a la lista.
    fireEvent.click(within(group).getByRole("button", { name: "Quitar selección" }));
    expect(screen.queryByRole("group", { name: "Selección" })).not.toBeInTheDocument();
    expect(within(toolbar).getByRole("button", { name: "Nueva carpeta" })).toBeVisible();
    expect(await row("Fotos")).toHaveFocus();
    // El menú lateral marca otras carpetas de solo lectura: se mira solo el contenido.
    expect(within(screen.getByRole("main")).queryByText(/solo lectura/)).not.toBeInTheDocument();
  });

  test("con permiso ver no hay acciones de edición y se avisa del solo lectura", async () => {
    setup({ "GET /shares/s2/entries": page([file("a.pdf")]) }, "/s/s2/");
    await dataRows();
    expect(screen.getByTitle("Permiso: Ver (montaje de solo lectura)")).toHaveTextContent(
      "Solo lectura",
    );
    expect(screen.getByText(/montada en solo lectura/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Subir" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Eliminar" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Descargar carpeta" })).toBeEnabled();
  });

  test("editar en un montaje de solo lectura tampoco muestra acciones de edición", async () => {
    setup({ "GET /shares/s3/entries": page([file("a.pdf")]) }, "/s/s3/");
    await dataRows();
    expect(screen.getByTitle("Permiso: Editar (montaje de solo lectura)")).toHaveClass(
      "text-warning",
    );
    expect(screen.queryByRole("button", { name: "Subir" })).not.toBeInTheDocument();
  });
});

describe("Explorador › errores", () => {
  test.each([
    [403, "FORBIDDEN", "Sin acceso"],
    [503, "SHARE_UNAVAILABLE", "La carpeta compartida no está montada"],
  ])("%i muestra «%s» y vuelta a Inicio", async (status, code, title) => {
    setup({ "GET /shares/s1/entries": apiError(status, code, `Mensaje ${code}`) });
    expect(await screen.findByRole("heading", { name: title })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(`Mensaje ${code}`);
    fireEvent.click(screen.getByRole("link", { name: "Ir a Inicio" }));
    await waitFor(() => expect(location()).toBe("/"));
  });

  test("503 y errores del servidor ofrecen Reintentar como acción principal", async () => {
    let calls = 0;
    setup({
      "GET /shares/s1/entries": () => {
        calls += 1;
        return calls === 1 ? apiError(500, "INTERNAL", "Fallo interno.") : page(ROOT);
      },
    });
    expect(await screen.findByRole("heading", { name: "No se pudo cargar la carpeta" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(await row("Fotos")).toBeInTheDocument();
  });

  test("404: la carpeta no existe, con salida a la raíz del share y a Inicio", async () => {
    setup(
      { "GET /shares/s1/entries": (_init, url) =>
          url.searchParams.get("path") === "Borrada" ? apiError(404, "NOT_FOUND", "No existe.") : page(ROOT) },
      "/s/s1/Borrada",
    );
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByRole("heading", { name: "Esta carpeta no existe" })).toBeInTheDocument();
    expect(alert).toHaveTextContent("Puede que se haya movido, renombrado o eliminado.");
    // Sin el mensaje del servidor repetido.
    expect(alert).not.toHaveTextContent("No existe.");
    // De lo que no existe no se dice ni el permiso ni cuántos elementos tiene.
    const header = screen.getByRole("heading", { level: 1, name: "Borrada" }).parentElement!;
    await waitFor(() => expect(within(header).queryByTitle(/^Permiso/)).toBeNull());
    expect(header).toHaveTextContent(/^Borrada$/);
    expect(within(alert).getByRole("link", { name: "Ir a Inicio" })).toHaveAttribute("href", "/");
    fireEvent.click(within(alert).getByRole("link", { name: "Ir a «peliculas»" }));
    await waitFor(() => expect(location()).toBe("/s/s1/"));
    expect(await row("Fotos")).toBeInTheDocument();
    expect(screen.getByTitle(/^Permiso/)).toBeInTheDocument();
  });

  test("404 en la raíz: solo la salida a Inicio", async () => {
    setup({ "GET /shares/s1/entries": apiError(404, "NOT_FOUND", "No existe.") });
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByRole("heading", { name: "Esta carpeta compartida no existe" })).toBeInTheDocument();
    expect(within(alert).getAllByRole("link").map((link) => link.textContent)).toEqual(["Ir a Inicio"]);
  });

  test("404 porque se quitó la carpeta compartida mientras se veía: se dice, sin volver a ella", async () => {
    let removed = false;
    const { client } = setup(
      {
        "GET /shares": () => ({ body: removed ? { shares: [] } : SHARES }),
        "GET /shares/s1/entries": () => (removed ? apiError(404, "NOT_FOUND", "No existe.") : page(ROOT)),
      },
      "/s/s1/Fotos",
    );
    expect(await row("Fotos")).toBeInTheDocument();
    removed = true;
    await act(() => client.refetchQueries({ queryKey: ["entries"] }));
    const heading = await screen.findByRole("heading", { name: "Esta carpeta compartida no existe" });
    const alert = heading.closest<HTMLElement>("[role=alert]")!;
    expect(alert).toHaveTextContent("Puede que un administrador la haya quitado");
    expect(within(alert).getAllByRole("link").map((link) => link.textContent)).toEqual(["Ir a Inicio"]);
    expect(screen.queryByRole("grid")).toBeNull();
    // Ni en el menú.
    expect(screen.queryByRole("link", { name: "peliculas" })).toBeNull();
  });

  test("servidor inalcanzable", async () => {
    setup({ "GET /shares/s1/entries": { status: 502 } });
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByRole("heading", { name: "Servidor inalcanzable" })).toBeInTheDocument();
    expect(within(alert).getByRole("button", { name: "Reintentar" })).toBeInTheDocument();
    expect(within(alert).getByRole("link", { name: "Ir a Inicio" })).toBeInTheDocument();
  });
});

function searchReply(results: Entry[], extra: Partial<SearchResult> = {}): MockReply {
  return {
    body: { query: "x", results, truncated: false, limit_reason: null, ...extra },
  };
}

describe("Explorador › búsqueda", () => {
  beforeEach(() => localStorage.clear());

  function search(value: string) {
    if (!screen.queryByRole("dialog", { name: "Buscar" })) {
      fireEvent.click(screen.getByRole("button", { name: "Buscar" }));
    }
    fireEvent.change(screen.getByRole("searchbox", { name: "Buscar en peliculas" }), {
      target: { value },
    });
  }

  test("resultados con ruta; carpeta navega y archivo abre el visor", async () => {
    const downloads = captureDownloads();
    const { calls } = setup({
      "GET /shares/s1/search": searchReply([
        dir("Documentos/Informes"),
        file("Documentos/Informes/informe final.pdf"),
      ]),
    });
    await dataRows();
    search("inform");
    expect(await screen.findByText("2 resultados.")).toBeInTheDocument();
    expect(calls.find((call) => call.path.endsWith("/search"))?.params).toEqual({ q: "inform" });
    const list = screen.getByRole("list", { name: "Resultados" });
    // Cada resultado lleva su carpeta (no la ruta con el nombre repetido).
    const [folder, pdf] = within(list).getAllByRole("button");
    expect(within(folder!).getByText("peliculas/Documentos")).toBeInTheDocument();
    expect(within(pdf!).getByText("peliculas/Documentos/Informes")).toBeInTheDocument();
    expect(pdf).toHaveAccessibleName(/^informe final\.pdf en peliculas\/Documentos\/Informes/);
    expect(within(pdf!).getByTitle("/Documentos/Informes/informe final.pdf")).toBeInTheDocument();
    expect(screen.getByRole("searchbox")).toHaveAttribute("placeholder", "Buscar en peliculas…");

    fireEvent.click(within(list).getByRole("button", { name: /^Informes/ }));
    await waitFor(() => expect(location()).toBe("/s/s1/Documentos/Informes"));
    expect(screen.queryByRole("dialog", { name: "Buscar" })).not.toBeInTheDocument();
    expect(downloads).toEqual([]);
  });

  test("resalta con <mark> la parte del nombre que coincide, sin mayúsculas ni acentos", async () => {
    setup({
      "GET /shares/s1/search": searchReply([
        file("Informe-Canción.pdf"),
        file("plantilla-informe.docx"),
      ]),
    });
    await dataRows();
    search("INFORME-CANCION");
    const list = await screen.findByRole("list", { name: "Resultados" });
    const marks = list.querySelectorAll("mark");
    expect([...marks].map((mark) => mark.textContent)).toEqual(["Informe-Canción"]);
    expect(marks[0]).toHaveClass("bg-accent/30", "text-fg");
    // El nombre accesible sigue entero.
    expect(
      within(list).getByRole("button", { name: /^Informe-Canción\.pdf en peliculas/ }),
    ).toBeInTheDocument();
  });

  test("un archivo de la búsqueda se abre en el visor dentro de su carpeta", async () => {
    const downloads = captureDownloads();
    setup({
      "GET /shares/s1/search": searchReply([file("Documentos/Informes/informe final.pdf")]),
    });
    await dataRows();
    search("inform");
    const list = await screen.findByRole("list", { name: "Resultados" });
    fireEvent.click(within(list).getByRole("button", { name: /informe final\.pdf/ }));
    await waitFor(() =>
      expect(location()).toBe("/s/s1/Documentos/Informes?ver=informe+final.pdf"),
    );
    expect(await screen.findByRole("dialog", { name: "informe final.pdf" })).toBeInTheDocument();
    expect(downloads).toEqual([]);
  });

  test("sin resultados; Escape borra lo escrito y, otra vez, cierra", async () => {
    setup({ "GET /shares/s1/search": searchReply([]) });
    await dataRows();
    search("zzz");
    expect(
      await screen.findByRole("heading", { name: "No hay resultados para «zzz» en peliculas" }),
    ).toBeInTheDocument();
    // El aviso para lectores de pantalla (role=status) sigue anunciándolo.
    expect(screen.getByText("No hay resultados para «zzz» en peliculas.")).toHaveAttribute(
      "role",
      "status",
    );
    fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Escape" });
    expect(screen.getByRole("searchbox")).toHaveValue("");
    expect(screen.queryByRole("region", { name: /Resultados de búsqueda/ })).not.toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Buscar" })).not.toBeInTheDocument();
  });

  test("aviso de límite de 200 resultados", async () => {
    setup({
      "GET /shares/s1/search": searchReply([file("a.pdf")], { truncated: true, limit_reason: "count" }),
    });
    await dataRows();
    search("a");
    expect(await screen.findByText(/Se muestran los primeros 200 resultados/)).toBeInTheDocument();
  });

  test("aviso de límite de 10 s", async () => {
    setup({
      "GET /shares/s1/search": searchReply([file("a.pdf")], {
        truncated: true,
        limit_reason: "timeout",
      }),
    });
    await dataRows();
    search("a");
    expect(
      await screen.findByText(/No dio tiempo a mirar todas las carpetas\. Si falta algo/),
    ).toBeInTheDocument();
  });

  test("sin resultados por falta de tiempo no dice que no haya nada", async () => {
    setup({ "GET /shares/s1/search": searchReply([], { truncated: true, limit_reason: "timeout" }) });
    await dataRows();
    search("zzz");
    expect(
      await screen.findByRole("heading", { name: "«zzz» no ha aparecido todavía" }),
    ).toBeInTheDocument();
    // Una sola explicación, sin el aviso de los resultados a medias.
    expect(screen.getAllByText(/No dio tiempo a mirar/).map((text) => text.textContent)).toEqual([
      "No dio tiempo a mirar todo peliculas. Abre la carpeta donde creas que está y busca desde ahí.",
    ]);
    expect(screen.queryByText(/No hay resultados/)).not.toBeInTheDocument();
  });

  test("los resultados anteriores siguen a la vista hasta que llegan los nuevos", async () => {
    setup({ "GET /shares/s1/search": searchReply([file("abc.pdf")]) });
    await dataRows();
    search("ab");
    const list = await screen.findByRole("list", { name: "Resultados" });
    vi.stubGlobal("fetch", () => new Promise(() => {}));
    search("abc");
    expect(await screen.findByText("Buscando…")).toBeInTheDocument();
    expect(list).toBeInTheDocument();
    expect(list).toHaveClass("opacity-60");
  });

  test("cambiar la consulta cancela la búsqueda en curso", async () => {
    const { fetchMock } = setup({ "GET /shares/s1/search": searchReply([file("abc.pdf")]) });
    const signals: (AbortSignal | null | undefined)[] = [];
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname.endsWith("/search")) {
        signals.push(init.signal);
        if (url.searchParams.get("q") === "ab") {
          return new Promise((_resolve, reject) =>
            init.signal?.addEventListener("abort", () =>
              reject(new DOMException("Cancelada", "AbortError")),
            ),
          );
        }
      }
      return fetchMock(input, init);
    });
    await dataRows();

    search("ab");
    expect(await screen.findByText("Buscando…")).toBeInTheDocument();
    await waitFor(() => expect(signals).toHaveLength(1));

    search("abc");
    expect(await screen.findByText("1 resultado.")).toBeInTheDocument();
    expect(signals).toHaveLength(2);
    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);
  });
});

describe("Explorador › móvil", () => {
  beforeEach(() => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(max-width: 639px)",
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
  });

  test("lista compacta sin columnas, con tamaño y fecha en línea secundaria", async () => {
    listView();
    setup();
    const informe = await row("informe.pdf");
    expect(screen.queryByRole("columnheader")).not.toBeInTheDocument();
    expect(informe).toHaveTextContent(`1,5 MB · ${formatDate(MODIFIED)}`);
    expect(screen.getByRole("button", { name: "Orden: Nombre: A–Z" })).toBeInTheDocument();
    // Un solo scroll: la lista no tiene caja con desplazamiento propio.
    for (const grid of screen.getAllByRole("grid")) {
      expect(grid.closest(".overflow-auto")).toBeNull();
      expect(grid.closest("[style*='max-height']")).toBeNull();
    }
  });

  test("toda la celda de la casilla selecciona (no abre) y conserva el nombre accesible", async () => {
    setup();
    const informe = await row("informe.pdf");
    const checkbox = within(informe).getByRole("checkbox", { name: "Seleccionar informe.pdf" });
    const label = checkbox.closest("label")!;
    expect(label.parentElement).toHaveAttribute("role", "gridcell");
    fireEvent.click(label);
    expect(informe).toHaveAttribute("aria-selected", "true");
    expect(location()).toBe("/s/s1/");
    fireEvent.click(label);
    expect(informe).toHaveAttribute("aria-selected", "false");
    expect(location()).toBe("/s/s1/");
  });

  test("migas compactas: share › … › padre › actual, con los niveles intermedios en «…»", async () => {
    setup({ "GET /shares/s1/entries": page([file("a/b/c/d/x.pdf")]) }, "/s/s1/a/b/c/d");
    await dataRows();
    const nav = screen.getByRole("navigation", { name: "Ruta" });
    const links = within(nav).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual(["peliculas", "c", "d"]);
    for (const link of links) expect(link).toHaveClass("min-h-11");
    const more = within(nav).getByRole("button", { name: "Carpetas intermedias (2)" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(more);
    expect(more).toHaveAttribute("aria-expanded", "true");
    const list = within(nav).getByRole("list", { name: "Carpetas intermedias" });
    expect(within(list).getAllByRole("link").map((link) => link.textContent)).toEqual(["a", "b"]);
    fireEvent.keyDown(within(list).getByRole("link", { name: "a" }), { key: "Escape" });
    expect(more).toHaveFocus();
    fireEvent.click(more);
    fireEvent.click(within(nav).getByRole("link", { name: "b" }));
    await waitFor(() => expect(location()).toBe("/s/s1/a/b"));
  });

  test("pulsación larga selecciona y muestra la barra de selección; un toque abre", async () => {
    const downloads = captureDownloads();
    setup({
      "POST /shares/s1/archive": {
        status: 201,
        body: { archive_id: "m1", expires_at: "2026-12-06T10:05:00Z", name: "peliculas.zip" },
      },
    });
    const fotos = await row("Fotos");

    vi.useFakeTimers();
    try {
      fireEvent.pointerDown(fotos, { button: 0, clientX: 5, clientY: 5 });
      act(() => vi.advanceTimersByTime(499));
      expect(fotos).toHaveAttribute("aria-selected", "false");
      act(() => vi.advanceTimersByTime(1));
      fireEvent.pointerUp(fotos);
      fireEvent.click(fotos);
    } finally {
      vi.useRealTimers();
    }
    expect(fotos).toHaveAttribute("aria-selected", "true");
    const bar = screen.getByRole("region", { name: "Selección" });
    expect(bar).toHaveTextContent("1 seleccionado");

    // Con selección en curso, un toque alterna en lugar de abrir.
    fireEvent.click(await row("informe.pdf"));
    expect(bar).toHaveTextContent("2 seleccionados");
    fireEvent.click(within(bar).getByRole("button", { name: "Descargar" }));
    await waitFor(() => expect(downloads).toEqual(["/api/v1/shares/s1/archive/m1"]));

    fireEvent.click(within(bar).getByRole("button", { name: "Quitar selección" }));
    expect(screen.queryByRole("region", { name: "Selección" })).not.toBeInTheDocument();

    // Sin selección, un toque en una carpeta la abre.
    fireEvent.click(await row("Documentos"));
    await waitFor(() => expect(location()).toBe("/s/s1/Documentos"));
  });

  test("soltar antes de 500 ms no selecciona", async () => {
    setup();
    const fotos = await row("Fotos");
    vi.useFakeTimers();
    try {
      fireEvent.pointerDown(fotos, { button: 0 });
      act(() => vi.advanceTimersByTime(300));
      fireEvent.pointerUp(fotos);
      act(() => vi.advanceTimersByTime(600));
    } finally {
      vi.useRealTimers();
    }
    expect(fotos).toHaveAttribute("aria-selected", "false");
  });
});
