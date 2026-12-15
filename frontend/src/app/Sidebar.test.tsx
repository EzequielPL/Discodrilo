import { fireEvent, screen, within } from "@testing-library/react";
import { adminMe, mockApi, renderApp, userMe } from "../../tests/utils";

const shares = {
  shares: [
    { id: "s1", name: "Películas", access: "edit", read_only: false, free_bytes: 1000 },
    { id: "s2", name: "Archivo", access: "view", read_only: true, free_bytes: null },
  ],
};

test("el menú lateral lista las carpetas autorizadas con su enlace y el solo lectura", async () => {
  mockApi({ "GET /me": { body: userMe }, "GET /shares": { body: shares } });
  renderApp("/cuenta");
  const nav = await screen.findByRole("navigation", { name: "Principal" });
  const folders = await within(nav).findByRole("list", { name: "Carpetas" });
  expect(within(folders).getByRole("link", { name: "Películas" })).toHaveAttribute(
    "href",
    "/s/s1/",
  );
  expect(within(folders).getByRole("link", { name: "Archivo (solo lectura)" })).toHaveAttribute(
    "href",
    "/s/s2/",
  );
  // Sin rol de administrador no aparece Usuarios.
  expect(within(nav).queryByRole("link", { name: "Usuarios" })).not.toBeInTheDocument();
});

test("«Transferencias» abre el panel de subidas, aunque esté vacío, y le da el foco", async () => {
  mockApi({ "GET /me": { body: adminMe }, "GET /shares": { body: { shares: [] } } });
  renderApp("/cuenta");
  const nav = await screen.findByRole("navigation", { name: "Principal" });
  expect(within(nav).getByRole("link", { name: "Usuarios" })).toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Subidas" })).not.toBeInTheDocument();

  fireEvent.click(within(nav).getByRole("button", { name: "Transferencias" }));
  const panel = screen.getByRole("region", { name: "Subidas" });
  expect(panel).toHaveFocus();
  expect(within(panel).getByText("No hay subidas en curso.")).toBeInTheDocument();

  fireEvent.click(within(panel).getByRole("button", { name: "Cerrar el panel de subidas" }));
  expect(screen.queryByRole("region", { name: "Subidas" })).not.toBeInTheDocument();
});

describe("«Papelera» según el acceso (RF-8)", () => {
  test.each([
    ["solo ver", [{ access: "view", read_only: false }]],
    ["editar sobre un montaje de solo lectura", [{ access: "edit", read_only: true }]],
    ["sin carpetas", []],
  ])("oculta con %s", async (_, access) => {
    const list = access.map((item, index) => ({
      id: `s${index}`,
      name: `c${index}`,
      free_bytes: null,
      ...item,
    }));
    mockApi({ "GET /me": { body: userMe }, "GET /shares": { body: { shares: list } } });
    renderApp("/cuenta");
    const nav = await screen.findByRole("navigation", { name: "Principal" });
    await within(nav).findByRole("link", { name: "Inicio" });
    // Espera a las carpetas antes de comprobar que no aparece.
    if (list.length) await within(nav).findByRole("list", { name: "Carpetas" });
    expect(within(nav).queryByRole("link", { name: "Papelera" })).not.toBeInTheDocument();
  });

  test("visible con editar en un montaje escribible", async () => {
    mockApi({ "GET /me": { body: userMe }, "GET /shares": { body: shares } });
    renderApp("/cuenta");
    const nav = await screen.findByRole("navigation", { name: "Principal" });
    expect(await within(nav).findByRole("link", { name: "Papelera" })).toHaveAttribute(
      "href",
      "/papelera",
    );
  });
});

test("escritorio: «Cerrar sesión» con texto", async () => {
  mockApi({ "GET /me": { body: userMe }, "GET /shares": { body: shares } });
  renderApp("/cuenta");
  const logout = await screen.findByRole("button", { name: "Cerrar sesión" });
  expect(logout).toHaveTextContent("Cerrar sesión");
  expect(logout.querySelector("svg")).toBeNull();
});

describe("móvil: franja de iconos (ADR 0027 §64)", () => {
  beforeEach(() => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "not all and (min-width: 48rem)",
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
  });

  async function franja(route: string, me = adminMe) {
    mockApi({
      "GET /me": { body: me },
      "GET /shares": { body: shares },
      "GET /shares/s1/entries": { body: { path: "", entries: [], next_cursor: null, total: 0 } },
    });
    renderApp(route);
    const nav = await screen.findByRole("navigation", { name: "Principal" });
    // Espera a las carpetas (la Papelera depende de ellas).
    if (me.role === "admin") await within(nav).findByRole("link", { name: "Papelera" });
    return nav;
  }

  const icon = (element: HTMLElement) => element.querySelector("svg")?.getAttribute("class") ?? "";
  const label = (element: HTMLElement, text: string) => within(element).getByText(text);

  test("solo las secciones como iconos, sin carpetas, con nombre accesible y 44 px", async () => {
    const nav = await franja("/");
    expect(within(nav).queryByRole("list", { name: "Carpetas" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: /Películas|Archivo/ })).toBeNull();
    const items = [
      within(nav).getByRole("link", { name: "Inicio" }),
      within(nav).getByRole("button", { name: "Transferencias" }),
      within(nav).getByRole("link", { name: "Papelera" }),
      within(nav).getByRole("link", { name: "Usuarios" }),
      within(nav).getByRole("link", { name: "Mi cuenta" }),
    ];
    expect(within(nav).getAllByRole("listitem")).toHaveLength(5);
    expect(items.map(icon)).toEqual([
      expect.stringContaining("lucide-house"),
      expect.stringContaining("lucide-arrow-up-down"),
      expect.stringContaining("lucide-trash-2"),
      expect.stringContaining("lucide-users"),
      expect.stringContaining("lucide-user-round"),
    ]);
    for (const item of items) expect(item).toHaveClass("min-h-11", "min-w-11");
    // Activo: Inicio, con su texto visible; los demás, solo para lectores de pantalla.
    const [home, transfers, trash, users, account] = items as [HTMLElement, ...HTMLElement[]];
    expect(home).toHaveAttribute("aria-current", "page");
    expect(label(home, "Inicio")).not.toHaveClass("sr-only");
    expect(label(transfers!, "Transferencias")).toHaveClass("sr-only");
    expect(label(trash!, "Papelera")).toHaveClass("sr-only");
    expect(label(users!, "Usuarios")).toHaveClass("sr-only");
    expect(label(account!, "Mi cuenta")).toHaveClass("sr-only");
    for (const item of [trash, users, account]) expect(item).not.toHaveAttribute("aria-current");
    // Sin degradado ni desplazamiento: la fila reparte el ancho.
    expect(document.querySelector("[data-fade]")).toBeNull();
    expect(nav).not.toHaveClass("overflow-x-auto");
    expect(within(nav).getByRole("list")).toHaveClass("justify-around");
  });

  test("la página activa muestra su texto; Inicio no", async () => {
    const nav = await franja("/papelera");
    const trash = within(nav).getByRole("link", { name: "Papelera" });
    expect(trash).toHaveAttribute("aria-current", "page");
    expect(label(trash, "Papelera")).not.toHaveClass("sr-only");
    const home = within(nav).getByRole("link", { name: "Inicio" });
    expect(home).not.toHaveAttribute("aria-current");
    expect(label(home, "Inicio")).toHaveClass("sr-only");
  });

  test("dentro de una carpeta, Inicio marca la sección (aria-current=true) y las migas dicen dónde", async () => {
    const nav = await franja("/s/s1/");
    const home = within(nav).getByRole("link", { name: "Inicio" });
    expect(home).toHaveAttribute("aria-current", "true");
    expect(label(home, "Inicio")).not.toHaveClass("sr-only");
    expect(await screen.findByRole("heading", { level: 1, name: "Películas" })).toBeInTheDocument();
    expect(within(screen.getByRole("navigation", { name: "Ruta" })).getByRole("link", { name: "Películas" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  test("lector: sin Papelera ni Usuarios", async () => {
    const view = {
      shares: [{ id: "s1", name: "Películas", access: "view", read_only: false, free_bytes: null }],
    };
    mockApi({ "GET /me": { body: userMe }, "GET /shares": { body: view } });
    renderApp("/cuenta");
    const nav = await screen.findByRole("navigation", { name: "Principal" });
    await screen.findByRole("heading", { level: 1, name: "Mi cuenta" });
    expect(within(nav).getAllByRole("listitem")).toHaveLength(3);
    expect(within(nav).queryByRole("link", { name: "Papelera" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Usuarios" })).toBeNull();
    const account = within(nav).getByRole("link", { name: "Mi cuenta" });
    expect(account).toHaveAttribute("aria-current", "page");
    expect(label(account, "Mi cuenta")).not.toHaveClass("sr-only");
  });

  test("«Cerrar sesión» es un botón de icono de 44 px", async () => {
    await franja("/cuenta");
    const logout = screen.getByRole("button", { name: "Cerrar sesión" });
    expect(logout).toHaveAttribute("title", "Cerrar sesión");
    expect(icon(logout)).toContain("lucide-log-out");
    expect(logout).toHaveClass("size-11");
    expect(logout).not.toHaveTextContent("Cerrar sesión");
  });
});

describe("carpetas del menú de escritorio (ADR 0027 §67)", () => {
  const many = (count: number) => ({
    shares: Array.from({ length: count }, (_, index) => ({
      id: `s${index}`,
      name: ["Ezequiel", "Películas", "documentos", "Daniel"][index] ?? `Carpeta ${index}`,
      access: "edit",
      read_only: false,
      free_bytes: null,
    })),
  });

  test.each([
    ["usuario", userMe, "Todavía no tienes acceso a ninguna carpeta."],
    ["admin", adminMe, "No hay carpetas montadas."],
  ])("sin carpetas, un aviso (%s)", async (_, me, message) => {
    mockApi({ "GET /me": { body: me }, "GET /shares": { body: { shares: [] } } });
    renderApp("/cuenta");
    const nav = await screen.findByRole("navigation", { name: "Principal" });
    expect(await within(nav).findByText(message)).toBeInTheDocument();
    expect(within(nav).queryByRole("list", { name: "Carpetas" })).toBeNull();
  });

  test("sin aviso si la lista no llega", async () => {
    mockApi({
      "GET /me": { body: userMe },
      "GET /shares": { status: 500, body: { code: "INTERNAL", message: "Error" } },
    });
    renderApp("/cuenta");
    const nav = await screen.findByRole("navigation", { name: "Principal" });
    // Sin datos (cargando o con error) no se afirma que no haya carpetas.
    expect(within(nav).queryByText(/ninguna carpeta|carpetas montadas/)).toBeNull();
  });

  test("sin filtro con pocas carpetas", async () => {
    mockApi({ "GET /me": { body: userMe }, "GET /shares": { body: many(8) } });
    renderApp("/cuenta");
    const nav = await screen.findByRole("navigation", { name: "Principal" });
    const folders = await within(nav).findByRole("list", { name: "Carpetas" });
    expect(within(folders).getAllByRole("link")).toHaveLength(8);
    expect(within(nav).queryByRole("searchbox", { name: "Filtrar carpetas" })).toBeNull();
  });

  test("con muchas, filtra sin distinguir mayúsculas ni acentos; Escape lo borra", async () => {
    mockApi({ "GET /me": { body: adminMe }, "GET /shares": { body: many(9) } });
    renderApp("/cuenta");
    const nav = await screen.findByRole("navigation", { name: "Principal" });
    const folders = await within(nav).findByRole("list", { name: "Carpetas" });
    const filter = within(nav).getByRole("searchbox", { name: "Filtrar carpetas" });

    fireEvent.change(filter, { target: { value: "PELICU" } });
    expect(within(folders).getAllByRole("link").map((link) => link.textContent)).toEqual([
      "Películas",
    ]);
    // Las secciones no se filtran.
    expect(within(nav).getByRole("link", { name: "Usuarios" })).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Mi cuenta" })).toBeInTheDocument();

    fireEvent.change(filter, { target: { value: "zzz" } });
    expect(within(folders).queryAllByRole("link")).toHaveLength(0);
    expect(within(nav).getByRole("status")).toHaveTextContent("Ninguna carpeta coincide.");

    fireEvent.keyDown(filter, { key: "Escape" });
    expect(filter).toHaveValue("");
    expect(within(folders).getAllByRole("link")).toHaveLength(9);
  });
});
