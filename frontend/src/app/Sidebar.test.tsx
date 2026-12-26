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

describe("discos y carpetas en el menú (ADR 0034 §11)", () => {
  afterEach(() => localStorage.clear());

  const share = (id: string, name: string, kind: "disk" | "folder") => ({
    id,
    name,
    kind,
    access: "edit",
    read_only: false,
    free_bytes: null,
    total_bytes: null,
    disk: null,
    inside: null,
  });
  async function menu(list: ReturnType<typeof share>[]) {
    mockApi({ "GET /me": { body: userMe }, "GET /shares": { body: { shares: list } } });
    renderApp("/cuenta");
    const nav = await screen.findByRole("navigation", { name: "Principal" });
    await within(nav).findByRole("link", { name: list[0]!.name });
    const names = (group: string) =>
      within(within(nav).getByRole("list", { name: group }))
        .getAllByRole("link")
        .map((link) => link.textContent);
    return { nav, names };
  }

  test("dos grupos con su título y su icono, también contraído", async () => {
    const { nav, names } = await menu([
      share("s1", "fotos", "folder"),
      share("d1", "Disco D", "disk"),
    ]);
    const check = () => {
      expect(names("Discos")).toEqual(["Disco D"]);
      expect(names("Carpetas")).toEqual(["fotos"]);
      const icon = (name: string) => within(nav).getByRole("link", { name }).querySelector("svg");
      expect(icon("Disco D")).toHaveClass("lucide-hard-drive");
      expect(icon("fotos")).toHaveClass("lucide-folder");
    };
    check();
    expect(within(nav).getByText("Discos")).not.toHaveClass("sr-only");
    fireEvent.click(within(nav).getByRole("button", { name: "Menú lateral" }));
    check();
    expect(within(nav).getByText("Discos")).toHaveClass("sr-only");
    expect(within(nav).getByRole("link", { name: "Disco D" })).toHaveAttribute("title", "Disco D");
  });

  test("solo con discos no hay grupo de carpetas", async () => {
    const { nav } = await menu([share("d1", "Disco D", "disk")]);
    expect(within(nav).getByRole("list", { name: "Discos" })).toBeInTheDocument();
    expect(within(nav).queryByText("Carpetas")).not.toBeInTheDocument();
  });

  test("el filtro cuenta y busca en los dos, y oculta el que no tiene resultados", async () => {
    const { nav, names } = await menu([
      share("d1", "Disco D", "disk"),
      ...Array.from({ length: 8 }, (_, index) => share(`s${index}`, `Carpeta ${index}`, "folder")),
    ]);
    const filter = within(nav).getByRole("searchbox", { name: "Filtrar discos y carpetas" });
    fireEvent.change(filter, { target: { value: "disco" } });
    expect(names("Discos")).toEqual(["Disco D"]);
    expect(within(nav).queryByRole("list", { name: "Carpetas" })).not.toBeInTheDocument();
    fireEvent.change(filter, { target: { value: "carpeta 3" } });
    expect(names("Carpetas")).toEqual(["Carpeta 3"]);
    expect(within(nav).queryByRole("list", { name: "Discos" })).not.toBeInTheDocument();
    fireEvent.change(filter, { target: { value: "zzz" } });
    expect(within(nav).getByRole("status")).toHaveTextContent("Ningún disco ni carpeta coincide.");
  });
});

test("«Transferencias» lleva a su página", async () => {
  mockApi({
    "GET /me": { body: adminMe },
    "GET /shares": { body: { shares: [] } },
    "GET /me/upload-history": { body: { entries: [], next_cursor: null } },
  });
  renderApp("/cuenta");
  const nav = await screen.findByRole("navigation", { name: "Principal" });
  expect(within(nav).getByRole("link", { name: "Usuarios" })).toBeInTheDocument();

  const link = within(nav).getByRole("link", { name: "Transferencias" });
  fireEvent.click(link);
  expect(await screen.findByRole("heading", { name: "Transferencias", level: 1 })).toBeInTheDocument();
  expect(link).toHaveAttribute("aria-current", "page");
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

describe("contraer el menú lateral en escritorio (ADR 0027 §87)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  const toggleOf = (nav: HTMLElement) => within(nav).getByRole("button", { name: "Menú lateral" });

  test("quedan los iconos y el símbolo, que lo vuelve a desplegar, y se recuerda", async () => {
    mockApi({ "GET /me": { body: userMe }, "GET /shares": { body: shares } });
    const { unmount } = renderApp("/cuenta");
    const nav = await screen.findByRole("navigation", { name: "Principal" });
    await within(nav).findByRole("list", { name: "Carpetas" });
    expect(toggleOf(nav)).toHaveAttribute("aria-expanded", "true");
    expect(within(nav).getByRole("img", { name: "discodrilo" })).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Inicio" })).not.toHaveAttribute("title");

    fireEvent.click(toggleOf(nav));
    expect(toggleOf(nav)).toHaveAttribute("aria-expanded", "false");
    expect(toggleOf(nav)).toHaveFocus();
    expect(toggleOf(nav).querySelector("img")).toHaveAttribute("src", "/logo.svg");
    expect(within(nav).queryByRole("img", { name: "discodrilo" })).not.toBeInTheDocument();
    // Los mismos elementos, con su nombre para lectores de pantalla y como `title`.
    for (const name of ["Inicio", "Transferencias", "Papelera", "Mi cuenta", "Películas"]) {
      const link = within(nav).getByRole("link", { name });
      expect(link).toHaveAttribute("title", name);
      expect(within(link).getByText(name)).toHaveClass("sr-only");
    }
    expect(within(nav).getByRole("list", { name: "Carpetas" })).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Archivo (solo lectura)" })).toBeInTheDocument();

    // Al volver a abrir la aplicación sigue contraído.
    unmount();
    renderApp("/cuenta");
    const again = await screen.findByRole("navigation", { name: "Principal" });
    expect(toggleOf(again)).toHaveAttribute("aria-expanded", "false");
    expect(toggleOf(again)).not.toHaveFocus();
    fireEvent.click(toggleOf(again));
    expect(toggleOf(again)).toHaveAttribute("aria-expanded", "true");
    expect(toggleOf(again)).toHaveFocus();
  });

  test("contraído se ven todas las carpetas y, al desplegarlo, el filtro sigue puesto", async () => {
    const many = Array.from({ length: 9 }, (_, index) => ({ ...shares.shares[0], id: `m${index}`, name: `c${index}` }));
    mockApi({ "GET /me": { body: userMe }, "GET /shares": { body: { shares: many } } });
    renderApp("/cuenta");
    const nav = await screen.findByRole("navigation", { name: "Principal" });
    fireEvent.change(await within(nav).findByRole("searchbox"), { target: { value: "c3" } });
    const folders = () => within(within(nav).getByRole("list", { name: "Carpetas" })).getAllByRole("link");
    expect(folders()).toHaveLength(1);

    fireEvent.click(toggleOf(nav));
    expect(within(nav).queryByRole("searchbox")).not.toBeInTheDocument();
    expect(folders()).toHaveLength(9);

    fireEvent.click(toggleOf(nav));
    expect(within(nav).getByRole("searchbox")).toHaveValue("c3");
    expect(folders()).toHaveLength(1);
  });

  test("con el almacenamiento del navegador bloqueado también funciona", async () => {
    const blocked = () => {
      throw new Error("bloqueado");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
    mockApi({ "GET /me": { body: userMe }, "GET /shares": { body: shares } });
    renderApp("/cuenta");
    const nav = await screen.findByRole("navigation", { name: "Principal" });
    fireEvent.click(toggleOf(nav));
    expect(toggleOf(nav)).toHaveAttribute("aria-expanded", "false");
  });
});

describe("usuario al pie del menú de escritorio (ADR 0027 §89)", () => {
  afterEach(() => localStorage.clear());

  async function pie(me = adminMe, extra: Parameters<typeof mockApi>[0] = {}) {
    const { calls } = mockApi({ "GET /me": { body: me }, "GET /shares": { body: shares }, ...extra });
    renderApp("/cuenta");
    const nav = await screen.findByRole("navigation", { name: "Principal" });
    return { nav, calls, user: within(nav).getByRole("button", { name: /^Usuario: / }) };
  }

  test("desplegado: inicial, nombre y rol; sin barra superior", async () => {
    const { user } = await pie();
    expect(user).toHaveAccessibleName(`Usuario: ${adminMe.username}, Administrador`);
    expect(within(user).getByText(adminMe.username.charAt(0).toUpperCase())).toBeInTheDocument();
    expect(within(user).getByText(adminMe.username)).toBeInTheDocument();
    expect(within(user).getByText("Administrador")).toBeInTheDocument();
    expect(screen.queryByRole("banner")).not.toBeInTheDocument();
    // «Cerrar sesión» solo está dentro del menú.
    expect(screen.queryByText("Cerrar sesión")).not.toBeInTheDocument();
  });

  test("sin rol de administrador, solo el nombre", async () => {
    const { user } = await pie(userMe);
    expect(user).toHaveAccessibleName(`Usuario: ${userMe.username}`);
    expect(user).not.toHaveTextContent("Administrador");
  });

  test("contraído: solo la inicial; el nombre, en el título y en el menú", async () => {
    const { nav, user } = await pie();
    fireEvent.click(within(nav).getByRole("button", { name: "Menú lateral" }));
    expect(within(user).getByText(adminMe.username.charAt(0).toUpperCase())).toBeInTheDocument();
    expect(within(user).queryByText(adminMe.username)).not.toBeInTheDocument();
    expect(user).toHaveAccessibleName(`Usuario: ${adminMe.username}, Administrador`);
    expect(user).toHaveAttribute("title", adminMe.username);
    fireEvent.click(user);
    const menu = within(nav).getByRole("menu", { name: `Usuario: ${adminMe.username}` });
    expect(within(menu).getByText(adminMe.username)).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Cerrar sesión" })).toHaveFocus();
  });

  test("el menú se cierra con Escape (devuelve el foco), con otro clic y al pulsar fuera", async () => {
    const { nav, user } = await pie();
    const menu = () => within(nav).queryByRole("menu");
    fireEvent.click(user);
    expect(user).toHaveAttribute("aria-expanded", "true");
    fireEvent.keyDown(within(nav).getByRole("menuitem", { name: "Cerrar sesión" }), { key: "Escape" });
    expect(menu()).not.toBeInTheDocument();
    expect(user).toHaveFocus();

    fireEvent.click(user);
    fireEvent.click(user);
    expect(menu()).not.toBeInTheDocument();

    fireEvent.keyDown(user, { key: "ArrowUp" });
    expect(menu()).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    expect(menu()).not.toBeInTheDocument();
  });

  test("«Cerrar sesión» sale y no se repite mientras tanto", async () => {
    const { nav, user, calls } = await pie(adminMe, { "POST /auth/logout": { status: 204 } });
    // La respuesta espera, para ver el estado intermedio.
    const reply = globalThis.fetch;
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    vi.stubGlobal("fetch", async (...args: Parameters<typeof fetch>) => {
      const response = await reply(...args);
      if (String(args[0]).endsWith("/auth/logout")) await held;
      return response;
    });
    fireEvent.click(user);
    fireEvent.click(within(nav).getByRole("menuitem", { name: "Cerrar sesión" }));
    const pending = await within(nav).findByRole("menuitem", { name: "Saliendo…" });
    expect(pending).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(pending);
    release();
    expect(await screen.findByRole("heading", { name: "Bienvenido a Discodrilo" })).toBeInTheDocument();
    expect(calls.filter((call) => call.path === "/auth/logout")).toHaveLength(1);
  });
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
      within(nav).getByRole("link", { name: "Transferencias" }),
      within(nav).getByRole("link", { name: "Papelera" }),
      within(nav).getByRole("link", { name: "Usuarios" }),
      within(nav).getByRole("link", { name: "Ajustes" }),
      within(nav).getByRole("link", { name: "Mi cuenta" }),
    ];
    expect(within(nav).getAllByRole("listitem")).toHaveLength(6);
    expect(items.map(icon)).toEqual([
      expect.stringContaining("lucide-house"),
      expect.stringContaining("lucide-arrow-up-down"),
      expect.stringContaining("lucide-trash-2"),
      expect.stringContaining("lucide-users"),
      expect.stringContaining("lucide-settings"),
      expect.stringContaining("lucide-user-round"),
    ]);
    for (const item of items) expect(item).toHaveClass("min-h-11", "min-w-11");
    // Activo: Inicio, con su texto visible; los demás, solo para lectores de pantalla.
    const [home, transfers, trash, users, settings, account] = items as [HTMLElement, ...HTMLElement[]];
    expect(home).toHaveAttribute("aria-current", "page");
    expect(label(home, "Inicio")).not.toHaveClass("sr-only");
    expect(label(transfers!, "Transferencias")).toHaveClass("sr-only");
    expect(label(trash!, "Papelera")).toHaveClass("sr-only");
    expect(label(users!, "Usuarios")).toHaveClass("sr-only");
    expect(label(account!, "Mi cuenta")).toHaveClass("sr-only");
    expect(label(settings!, "Ajustes")).toHaveClass("sr-only");
    for (const item of [transfers, trash, users, settings, account])
      expect(item).not.toHaveAttribute("aria-current");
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
    ["admin", adminMe, "Todavía no has añadido carpetas."],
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
    expect(within(nav).queryByText(/ninguna carpeta|añadido carpetas/)).toBeNull();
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
