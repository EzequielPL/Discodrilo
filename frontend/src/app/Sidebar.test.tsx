import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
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
      expect(icon("Disco D")).toHaveAttribute("data-icon", "disk");
      expect(icon("fotos")).toHaveAttribute("data-icon", "folder");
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

  // ADR 0027 §122.
  test("cada título dice cuántos hay y pliega su grupo; se recuerda", async () => {
    const list = [
      share("d1", "Disco D", "disk"),
      share("s1", "fotos", "folder"),
      share("s2", "música", "folder"),
    ];
    const { nav, names } = await menu(list);
    const folders = within(nav).getByRole("button", { name: "Carpetas 2" });
    expect(within(nav).getByRole("button", { name: "Discos 1" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(folders).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(folders);
    expect(folders).toHaveAttribute("aria-expanded", "false");
    expect(within(nav).queryByRole("list", { name: "Carpetas" })).not.toBeInTheDocument();
    expect(names("Discos")).toEqual(["Disco D"]);

    // Contraído a iconos no hay título que pulsar: se ven todas. Al desplegarlo, sigue plegado.
    fireEvent.click(within(nav).getByRole("button", { name: "Menú lateral" }));
    expect(names("Carpetas")).toEqual(["fotos", "música"]);
    fireEvent.click(within(nav).getByRole("button", { name: "Menú lateral" }));
    expect(within(nav).queryByRole("list", { name: "Carpetas" })).not.toBeInTheDocument();

    cleanup();
    const { nav: again, names: namesAgain } = await menu(list);
    const reopened = within(again).getByRole("button", { name: "Carpetas 2" });
    expect(reopened).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(reopened);
    expect(namesAgain("Carpetas")).toEqual(["fotos", "música"]);
  });

  test("plegado, la carpeta abierta sigue a la vista", async () => {
    localStorage.setItem("discodrilo:menu-plegados", "carpetas");
    mockApi({
      "GET /me": { body: userMe },
      "GET /shares": {
        body: {
          shares: [
            share("d1", "Disco D", "disk"),
            share("s1", "fotos", "folder"),
            share("s2", "música", "folder"),
          ],
        },
      },
      "GET /shares/s2/entries": { body: { entries: [], total: 0, folders: 0, next_cursor: null } },
    });
    renderApp("/s/s2/");
    const nav = await screen.findByRole("navigation", { name: "Principal" });
    const folders = await within(nav).findByRole("list", { name: "Carpetas" });
    const links = within(folders).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual(["música"]);
    expect(links[0]).toHaveAttribute("aria-current", "page");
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

describe("«Transferencias» para quien solo puede ver (ADR 0027 §149)", () => {
  const share = (access: string, read_only = false) => ({
    shares: [{ id: "s1", name: "Archivo", access, read_only, free_bytes: null }],
  });
  const empty = { body: { entries: [], next_cursor: null } };
  const upload = {
    id: "h1",
    share_id: "s1",
    path: "a.txt",
    size_bytes: 1,
    result: "completed",
    created_at: "2026-12-01T00:00:00Z",
    finished_at: "2026-12-01T00:00:01Z",
  };

  async function menu(body: unknown, history = empty, unfinished: unknown[] = []) {
    const { calls } = mockApi({
      "GET /me": { body: userMe },
      "GET /shares": { body },
      "GET /me/upload-history": history as { body: unknown },
      "GET /me/uploads": { body: { uploads: unfinished } },
    });
    renderApp("/cuenta");
    const nav = await screen.findByRole("navigation", { name: "Principal" });
    await within(nav).findByRole("list", { name: "Carpetas" });
    const asked = (path: string) => calls.some((call) => call.path === path);
    return { nav, asked };
  }
  const link = (nav: HTMLElement) => within(nav).queryByRole("link", { name: "Transferencias" });

  test.each([
    ["ver", share("view")],
    ["editar sobre un montaje de solo lectura", share("edit", true)],
  ])("con %s y sin historial, no sale", async (_, body) => {
    const { nav, asked } = await menu(body);
    await waitFor(() => expect(asked("/me/upload-history") && asked("/me/uploads")).toBe(true));
    await act(async () => {});
    expect(link(nav)).not.toBeInTheDocument();
  });

  test("con algo en el historial, sale", async () => {
    const { nav } = await menu(share("view"), { body: { entries: [upload], next_cursor: null } } as never);
    await waitFor(() => expect(link(nav)).toBeInTheDocument());
  });

  test("con una subida a medias, sale", async () => {
    const { nav } = await menu(share("view"), empty, [{ id: "u1", share_id: "s1", path: "b.txt" }]);
    await waitFor(() => expect(link(nav)).toBeInTheDocument());
  });

  test("quien puede subir la tiene, sin preguntar por el historial", async () => {
    const { nav, asked } = await menu(share("edit"));
    expect(link(nav)).toBeInTheDocument();
    expect(asked("/me/upload-history")).toBe(false);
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
    for (const name of ["Inicio", "Transferencias", "Papelera", "Películas"]) {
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

  test("mientras cambia de ancho, el contenido es el de desplegado (§161)", async () => {
    mockApi({ "GET /me": { body: userMe }, "GET /shares": { body: shares } });
    renderApp("/cuenta");
    const nav = await screen.findByRole("navigation", { name: "Principal" });
    let finish = () => {};
    nav.getAnimations = () => [
      { finished: new Promise<void>((resolve) => (finish = resolve)) } as unknown as Animation,
    ];
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    const text = () => within(within(nav).getByRole("link", { name: "Inicio" })).getByText("Inicio");

    // Al contraer, los textos siguen hasta el final.
    fireEvent.click(toggleOf(nav));
    expect(toggleOf(nav)).toHaveAttribute("aria-expanded", "false");
    expect(nav).toHaveClass("w-rail", "overflow-x-clip");
    expect(text()).not.toHaveClass("sr-only");
    await act(async () => finish());
    expect(text()).toHaveClass("sr-only");
    expect(nav).not.toHaveClass("overflow-x-clip");
    expect(toggleOf(nav)).toHaveFocus();

    // Al desplegar, están desde el principio y el foco no desplaza la columna.
    fireEvent.click(toggleOf(nav));
    expect(nav).toHaveClass("w-sidebar", "overflow-x-clip");
    expect(text()).not.toHaveClass("sr-only");
    expect(toggleOf(nav)).toHaveFocus();
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
    await act(async () => finish());
    expect(nav).not.toHaveClass("overflow-x-clip");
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

  test("las notificaciones van a su lado y, contraído, encima", async () => {
    const { nav, user } = await pie();
    const bell = within(nav).getByRole("button", { name: "Notificaciones" });
    const buttons = () => within(nav).getAllByRole("button").slice(-2);
    expect(buttons()).toEqual([user, bell]);
    fireEvent.click(within(nav).getByRole("button", { name: "Menú lateral" }));
    expect(buttons()).toEqual([bell, user]);
  });

  test("«Mi cuenta» está en el menú, marcada si se está en ella", async () => {
    const { nav, user } = await pie();
    expect(within(nav).queryByRole("link", { name: "Mi cuenta" })).not.toBeInTheDocument();
    expect(user).toHaveAttribute("data-current");
    fireEvent.click(user);
    const account = within(nav).getByRole("menuitem", { name: "Mi cuenta" });
    expect(account).toHaveFocus();
    expect(account).toHaveAttribute("href", "/cuenta");
    expect(account).toHaveAttribute("aria-current", "page");
    fireEvent.click(account);
    expect(within(nav).queryByRole("menu")).not.toBeInTheDocument();

    fireEvent.click(within(nav).getByRole("link", { name: "Inicio" }));
    expect(user).not.toHaveAttribute("data-current");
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
    expect(within(menu).getByRole("menuitem", { name: "Mi cuenta" })).toHaveFocus();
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

describe("móvil: barra al pie (ADR 0027 §114)", () => {
  beforeEach(() => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "not all and (min-width: 48rem)",
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
  });

  async function bar(route: string, me = adminMe) {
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

  test("solo las secciones, con su nombre a la vista y 44 px, después del contenido", async () => {
    const nav = await bar("/");
    expect(screen.getByRole("main").nextElementSibling).toBe(nav);
    expect(within(nav).queryByRole("list", { name: "Carpetas" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: /Películas|Archivo/ })).toBeNull();
    const items = [
      within(nav).getByRole("link", { name: "Inicio" }),
      within(nav).getByRole("link", { name: "Transferencias" }),
      within(nav).getByRole("link", { name: "Papelera" }),
      within(nav).getByRole("link", { name: "Usuarios" }),
      within(nav).getByRole("link", { name: "Ajustes" }),
    ];
    expect(within(nav).getAllByRole("listitem")).toHaveLength(5);
    expect(items.map(icon)).toEqual([
      expect.stringContaining("lucide-house"),
      expect.stringContaining("lucide-arrow-up-down"),
      expect.stringContaining("lucide-trash-2"),
      expect.stringContaining("lucide-users"),
      expect.stringContaining("lucide-settings"),
    ]);
    for (const item of items) expect(item).toHaveClass("min-h-11", "min-w-13");
    expect(nav.querySelector(".sr-only")).toBeNull();
    expect(items.map((item) => item.getAttribute("aria-current"))).toEqual([
      "page",
      ...Array(4).fill(null),
    ]);
  });

  test("marca la página activa; Inicio no", async () => {
    const nav = await bar("/papelera");
    expect(within(nav).getByRole("link", { name: "Papelera" })).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByRole("link", { name: "Inicio" })).not.toHaveAttribute("aria-current");
  });

  test("dentro de una carpeta, Inicio marca la sección (aria-current=true) y las migas dicen dónde", async () => {
    const nav = await bar("/s/s1/");
    const home = within(nav).getByRole("link", { name: "Inicio" });
    expect(home).toHaveAttribute("aria-current", "true");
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
    expect(within(nav).getAllByRole("listitem")).toHaveLength(1);
    expect(within(nav).queryByRole("link", { name: "Papelera" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Usuarios" })).toBeNull();
  });

  test("el usuario, en la cabecera: la inicial, y su nombre y sus opciones en el menú", async () => {
    await bar("/cuenta");
    const header = within(screen.getByRole("banner"));
    const user = header.getByRole("button", { name: `Usuario: ${adminMe.username}, Administrador` });
    expect(user).toHaveClass("size-11");
    expect(within(user).queryByText(adminMe.username)).not.toBeInTheDocument();
    fireEvent.click(user);
    const menu = within(header.getByRole("menu", { name: `Usuario: ${adminMe.username}` }));
    expect(menu.getByText(adminMe.username)).toBeInTheDocument();
    expect(menu.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Mi cuenta",
      "Cerrar sesión",
    ]);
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

  test("al recargar, la carpeta abierta queda a la vista cuando llega la lista", async () => {
    const seen: (string | null)[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      if (this.closest("nav[aria-label='Principal']")) seen.push(this.textContent);
    };
    try {
      mockApi({
        "GET /me": { body: userMe },
        "GET /shares": { body: many(30) },
        "GET /shares/s29/entries": { body: { entries: [], total: 0, folders: 0, next_cursor: null } },
      });
      renderApp("/s/s29/");
      const nav = await screen.findByRole("navigation", { name: "Principal" });
      await within(nav).findByRole("link", { name: "Carpeta 29" });
      expect(seen).toContain("Carpeta 29");
    } finally {
      Reflect.deleteProperty(Element.prototype, "scrollIntoView");
    }
  });

  test("aunque sean muchas, sin filtro; si no hay discos, el título no se pliega", async () => {
    mockApi({ "GET /me": { body: userMe }, "GET /shares": { body: many(30) } });
    renderApp("/cuenta");
    const nav = await screen.findByRole("navigation", { name: "Principal" });
    const folders = await within(nav).findByRole("list", { name: "Carpetas" });
    expect(within(folders).getAllByRole("link")).toHaveLength(30);
    expect(within(nav).getByText("30")).toBeInTheDocument();
    expect(within(nav).queryByRole("searchbox")).not.toBeInTheDocument();
    expect(within(nav).queryByRole("button", { name: /^Carpetas/ })).not.toBeInTheDocument();
  });
});
