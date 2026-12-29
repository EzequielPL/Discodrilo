import { fireEvent, screen, within } from "@testing-library/react";
import { adminMe, apiError, mockApi, renderApp, userMe } from "../../../tests/utils";

describe("RequireAuth", () => {
  test("sin sesión (401) redirige a /login con ?next de la ruta pedida", async () => {
    mockApi({ "GET /me": apiError(401, "UNAUTHENTICATED", "Inicia sesión.") });
    renderApp("/admin/usuarios?x=1");
    expect(await screen.findByRole("heading", { name: "Bienvenido a Discodrilo" })).toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent(
      `/login?next=${encodeURIComponent("/admin/usuarios?x=1")}`,
    );
    // Primera visita: no es una sesión caducada.
    expect(screen.queryByText(/sesión ha caducado/)).not.toBeInTheDocument();
  });

  test("si la sesión caduca durante el uso muestra el aviso en el login", async () => {
    mockApi({
      "GET /me": [{ body: adminMe }, apiError(401, "UNAUTHENTICATED", "Inicia sesión.")],
      "GET /shares": apiError(401, "UNAUTHENTICATED", "Inicia sesión."),
    });
    renderApp("/");
    expect(await screen.findByText("Tu sesión ha caducado. Vuelve a iniciar sesión.")).toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent("/login?next=%2F");
  });

  test("antes del primer arranque (409 SETUP_REQUIRED) redirige a la bienvenida", async () => {
    mockApi({
      "GET /me": apiError(409, "SETUP_REQUIRED", "Falta crear el administrador."),
      "GET /setup/status": { body: { setup_required: true } },
    });
    renderApp("/");
    expect(await screen.findByRole("heading", { name: "Te damos la bienvenida" })).toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent("/bienvenida");
  });

  test("muestra «servidor inalcanzable» si falla la red y permite reintentar", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetchMock);
    renderApp("/");
    expect(await screen.findByRole("heading", { name: "Servidor inalcanzable" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test("un usuario normal no ve «Usuarios» y la ruta de admin dice sin permiso", async () => {
    mockApi({ "GET /me": { body: userMe } });
    renderApp("/admin/usuarios");
    expect(await screen.findByRole("heading", { name: "Sin permiso" })).toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveTextContent("solo está disponible para administradores");
    const nav = screen.getByRole("navigation", { name: "Principal" });
    expect(nav).not.toHaveTextContent("Usuarios");
    fireEvent.click(within(screen.getByRole("main")).getByRole("link", { name: "Ir a Inicio" }));
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/);
  });

  test("ruta desconocida muestra la página 404", async () => {
    mockApi({ "GET /me": { body: adminMe } });
    renderApp("/no-existe");
    expect(await screen.findByRole("heading", { name: "Página no encontrada" })).toBeInTheDocument();
  });

  test("cerrar sesión hace POST /auth/logout con CSRF y vuelve al login", async () => {
    const { calls } = mockApi({
      "GET /me": { body: adminMe },
      "GET /shares": { body: { shares: [] } },
      "POST /auth/logout": { status: 204 },
    });
    renderApp("/");
    fireEvent.click(await screen.findByRole("button", { name: /^Usuario: / }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Cerrar sesión" }));
    expect(await screen.findByRole("heading", { name: "Bienvenido a Discodrilo" })).toBeInTheDocument();
    const logout = calls.find((c) => c.path === "/auth/logout");
    expect(logout?.headers["X-CSRF-Token"]).toBe("csrf-ana");
  });
});
