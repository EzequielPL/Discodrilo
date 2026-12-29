import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { stubCompactScreen } from "../../../tests/explorer";
import { adminMe, apiError, mockApi, renderApp } from "../../../tests/utils";

const users = {
  users: [
    { id: "u1", username: "ana", role: "admin", created_at: "2026-12-01T10:00:00Z", permissions: { view: 0, edit: 0 } },
    { id: "u2", username: "luis", role: "user", created_at: "2026-12-02T10:00:00Z", permissions: { view: 2, edit: 1 } },
  ],
};

describe("Admin › Usuarios", () => {
  test("lista con rol y resumen de permisos", async () => {
    mockApi({ "GET /me": { body: adminMe }, "GET /admin/users": { body: users } });
    renderApp("/admin/usuarios");
    const table = await screen.findByRole("table");
    const rows = within(table).getAllByRole("row");
    expect(rows[1]).toHaveTextContent("Administrador");
    expect(rows[1]).toHaveTextContent("Acceso total");
    expect(rows[2]).toHaveTextContent("Editar: 1 carpetaSolo ver: 2 carpetas");
    await waitFor(() => expect(document.title).toBe("Usuarios — Discodrilo"));
  });

  test("dice qué carpetas edita y cuáles solo ve; con muchas, resume", async () => {
    const names = ["Documentos", "Fotos", "Música", "Películas", "Series", "Trabajo", "Viejo"];
    mockApi({
      "GET /me": { body: adminMe },
      "GET /admin/users": {
        body: {
          users: [users.users[0], { ...users.users[1], permissions: { view: 1, edit: 6 } }],
        },
      },
      "GET /admin/shares": {
        body: { shares: names.map((name) => ({ id: name, name, contained_in: [], available: true })) },
      },
      "GET /admin/users/u2": {
        body: {
          ...users.users[1],
          permissions: names.map((name) => ({
            share_id: name,
            level: name === "Fotos" ? "view" : "edit",
          })),
        },
      },
    });
    renderApp("/admin/usuarios");
    // «Fotos» cabe; las 6 que edita, no: solo cuántas, y el detalle en su ficha.
    expect(
      await screen.findByRole("cell", { name: /^Editar: 6 carpetas\s*Solo ver: Fotos$/ }),
    ).toBeInTheDocument();
  });

  test("hasta cinco carpetas, todas por su nombre", async () => {
    const names = ["Documentos", "Fotos", "Música", "Películas", "Series"];
    mockApi({
      "GET /me": { body: adminMe },
      "GET /admin/users": {
        body: {
          users: [users.users[0], { ...users.users[1], permissions: { view: 0, edit: 5 } }],
        },
      },
      "GET /admin/shares": {
        body: { shares: names.map((name) => ({ id: name, name, contained_in: [], available: true })) },
      },
      "GET /admin/users/u2": {
        body: {
          ...users.users[1],
          permissions: names.map((name) => ({ share_id: name, level: "edit" })),
        },
      },
    });
    renderApp("/admin/usuarios");
    expect(
      await screen.findByRole("cell", { name: `Editar: ${names.join(", ")}` }),
    ).toBeInTheDocument();
  });

  test("las acciones van en un menú: su ficha y eliminar", async () => {
    mockApi({ "GET /me": { body: adminMe }, "GET /admin/users": { body: users } });
    renderApp("/admin/usuarios");
    const button = await screen.findByRole("button", { name: "Acciones de luis" });
    fireEvent.click(button);
    const menu = within(screen.getByRole("menu", { name: "Acciones de luis" }));
    expect(menu.getByRole("menuitem", { name: "Cambiar datos y permisos" })).toHaveAttribute(
      "href",
      "/admin/usuarios/u2",
    );
    fireEvent.click(menu.getByRole("menuitem", { name: "Eliminar usuario" }));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    const dialog = screen.getByRole("dialog", { name: "Eliminar usuario" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect(button).toHaveFocus();
  });

  describe("móvil", () => {
    stubCompactScreen();

    test("lista de filas apiladas en lugar de tabla, con sus acciones en cada una", async () => {
      mockApi({ "GET /me": { body: adminMe }, "GET /admin/users": { body: users } });
      renderApp("/admin/usuarios");
      // Lista y no tabla (ADR 0027 §57): sin columnas que obliguen a desplazarse.
      const list = await screen.findByRole("list", { name: "Usuarios" });
      expect(screen.queryByRole("table")).not.toBeInTheDocument();
      const [ana, luis] = within(list).getAllByRole("listitem");
      expect(ana).toHaveTextContent("ana(tú)");
      expect(ana).toHaveTextContent("AdministradorAcceso total");
      expect(luis).toHaveTextContent("luis · UsuarioEditar: 1 carpetaSolo ver: 2 carpetas");
      expect(within(luis!).getByRole("link", { name: "luis" })).toHaveAttribute(
        "href",
        "/admin/usuarios/u2",
      );
      fireEvent.click(within(luis!).getByRole("button", { name: "Acciones de luis" }));
      fireEvent.click(within(luis!).getByRole("menuitem", { name: "Eliminar usuario" }));
      expect(screen.getByRole("dialog", { name: "Eliminar usuario" })).toHaveTextContent("¿Eliminar a «luis»?");
    });
  });

  describe("aviso de carpetas sin acceso", () => {
    const share = (id: string, name: string, available = true, containedIn: string[] = []) => ({
      id,
      name,
      kind: "folder",
      mount: name,
      path: "",
      disk: null,
      contained_in: containedIn,
      available,
      read_only: false,
      last_seen_at: "2026-12-06T10:00:00Z",
    });
    const shares = {
      shares: [share("s1", "documentos"), share("s2", "fotos"), share("s3", "películas"), share("s4", "viejo", false)],
    };
    const summary = (id: string, username: string, view: number, edit: number) => ({
      id,
      username,
      role: "user",
      created_at: "2026-12-02T10:00:00Z",
      permissions: { view, edit },
    });
    /** Deja terminar las peticiones simuladas pendientes (shares y detalles). */
    const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    const detail = (id: string, permissions: { share_id: string; level: string }[]) => ({
      body: { id, username: id, role: "user", created_at: "", updated_at: "", permissions },
    });

    test("nombra los shares presentes que ningún otro usuario puede abrir", async () => {
      const { calls } = mockApi({
        "GET /me": { body: adminMe },
        "GET /admin/users": {
          body: {
            users: [users.users[0], summary("u2", "luis", 1, 1), summary("u3", "eva", 0, 0)],
          },
        },
        "GET /admin/shares": { body: shares },
        // El ausente («viejo») no cuenta, y «none» tampoco da acceso.
        "GET /admin/users/u2": detail("u2", [
          { share_id: "s1", level: "view" },
          { share_id: "s4", level: "edit" },
          { share_id: "s2", level: "none" },
        ]),
      });
      renderApp("/admin/usuarios");
      const alert = await screen.findByText(/Nadie más tiene acceso a/);
      expect(alert.closest("[role=status]")).toHaveTextContent(
        "Aviso: Nadie más tiene acceso a: fotos, películas. Asigna permisos desde cada usuario.",
      );
      // Solo se pide el detalle de quien tiene algún permiso.
      expect(calls.filter((call) => call.path.startsWith("/admin/users/")).map((call) => call.path)).toEqual([
        "/admin/users/u2",
      ]);
    });

    test("sin aviso si todos los shares tienen a alguien", async () => {
      mockApi({
        "GET /me": { body: adminMe },
        "GET /admin/users": { body: { users: [users.users[0], summary("u2", "luis", 3, 0)] } },
        "GET /admin/shares": { body: shares },
        "GET /admin/users/u2": detail("u2", [
          { share_id: "s1", level: "view" },
          { share_id: "s2", level: "view" },
          { share_id: "s3", level: "view" },
        ]),
      });
      renderApp("/admin/usuarios");
      await screen.findByRole("table");
      await settle();
      expect(screen.queryByText(/Nadie más/)).not.toBeInTheDocument();
    });

    test("quien ve el disco también llega a las carpetas de dentro", async () => {
      mockApi({
        "GET /me": { body: adminMe },
        "GET /admin/users": { body: { users: [users.users[0], summary("u2", "luis", 1, 0)] } },
        "GET /admin/shares": {
          body: {
            shares: [
              share("d1", "Disco D"),
              share("s1", "peliculas", true, ["d1"]),
              share("s2", "fotos"),
            ],
          },
        },
        "GET /admin/users/u2": detail("u2", [{ share_id: "d1", level: "view" }]),
      });
      renderApp("/admin/usuarios");
      const alert = await screen.findByText(/Nadie más tiene acceso a/);
      expect(alert.closest("[role=status]")).toHaveTextContent("Nadie más tiene acceso a: fotos.");
    });

    test("sin aviso si el admin es el único usuario", async () => {
      mockApi({
        "GET /me": { body: adminMe },
        "GET /admin/users": { body: { users: [users.users[0]] } },
        "GET /admin/shares": { body: shares },
      });
      renderApp("/admin/usuarios");
      await screen.findByRole("table");
      await settle();
      expect(screen.queryByText(/Nadie más/)).not.toBeInTheDocument();
    });

    test("sin aviso a medias si falla el detalle de algún usuario", async () => {
      mockApi({
        "GET /me": { body: adminMe },
        "GET /admin/users": { body: { users: [users.users[0], summary("u2", "luis", 1, 0)] } },
        "GET /admin/shares": { body: shares },
        "GET /admin/users/u2": apiError(500, "INTERNAL", "Fallo"),
      });
      renderApp("/admin/usuarios");
      await screen.findByRole("table");
      await settle();
      expect(screen.queryByText(/Nadie más/)).not.toBeInTheDocument();
    });
  });

  test("al único administrador no se le puede eliminar, y dice por qué", async () => {
    mockApi({ "GET /me": { body: adminMe }, "GET /admin/users": { body: users } });
    renderApp("/admin/usuarios");
    fireEvent.click(await screen.findByRole("button", { name: "Acciones de ana" }));
    const item = screen.getByRole("menuitem", { name: /^Eliminar usuario\s*Es el único administrador\.$/ });
    expect(item).toHaveAttribute("aria-disabled", "true");
    // Con el teclado se llega a ella, para leer el motivo.
    fireEvent.keyDown(screen.getByRole("menu"), { key: "End" });
    expect(item).toHaveFocus();
    fireEvent.click(item);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("menu")).toBeInTheDocument();

    // A un usuario normal, sí.
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Acciones de luis" }));
    const other = screen.getByRole("menuitem", { name: "Eliminar usuario" });
    expect(other).not.toHaveAttribute("aria-disabled");
  });

  test("con dos administradores se puede eliminar uno; si ya es el último, lo dice el servidor", async () => {
    mockApi({
      "GET /me": { body: adminMe },
      // La lista puede estar anticuada: el otro dejó de ser administrador en otra sesión.
      "GET /admin/users": { body: { users: [users.users[0], { ...users.users[1], role: "admin" }] } },
      "DELETE /admin/users/u1": apiError(409, "CONFLICT", "Es el único administrador. Nombra a otro antes de cambiarle el rol o eliminarlo."),
    });
    renderApp("/admin/usuarios");
    fireEvent.click(await screen.findByRole("button", { name: "Acciones de ana" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Eliminar usuario" }));
    const dialog = screen.getByRole("dialog", { name: "Eliminar usuario" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Eliminar" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Es el único administrador. Nombra a otro antes de cambiarle el rol o eliminarlo.",
    );
  });

  test("al crear con datos que faltan, el foco va al primer error (§139)", async () => {
    const { calls } = mockApi({
      "GET /me": { body: adminMe },
      "GET /admin/users": { body: users },
      "GET /admin/shares": { body: { shares: [] } },
    });
    renderApp("/admin/usuarios");
    fireEvent.click(await screen.findByRole("button", { name: "Nuevo usuario" }));
    const submit = screen.getByRole("button", { name: "Crear usuario" });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    expect(screen.getByLabelText("Usuario")).toHaveFocus();
    expect(screen.getByLabelText("Usuario")).toHaveAccessibleDescription("Escribe un nombre de usuario.");

    // Corregido el primero, va al siguiente.
    fireEvent.change(screen.getByLabelText("Usuario"), { target: { value: "eva" } });
    fireEvent.click(submit);
    expect(screen.getByLabelText("Contraseña")).toHaveFocus();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  test("con datos sin guardar, cerrar el formulario pregunta (§147)", async () => {
    mockApi({
      "GET /me": { body: adminMe },
      "GET /admin/users": { body: users },
      "GET /admin/shares": { body: { shares: [] } },
    });
    renderApp("/admin/usuarios");
    const toggle = await screen.findByRole("button", { name: "Nuevo usuario" });
    // Sin nada escrito se cierra sin más.
    fireEvent.click(toggle);
    expect(screen.getByText(/^Ninguno: no ve el disco o la carpeta/)).toBeInTheDocument();
    fireEvent.click(toggle);
    expect(screen.queryByLabelText("Usuario")).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.click(toggle);
    fireEvent.change(screen.getByLabelText("Usuario"), { target: { value: "eva" } });
    fireEvent.click(toggle);
    expect(screen.getByRole("dialog", { name: "¿Cerrar sin guardar?" })).toHaveTextContent(
      "Los datos del usuario nuevo están sin guardar. Si cierras el formulario ahora, se perderán.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Seguir aquí" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Usuario")).toHaveValue("eva");

    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: "Cerrar sin guardar" }));
    expect(screen.queryByLabelText("Usuario")).not.toBeInTheDocument();
    fireEvent.click(toggle);
    expect(screen.getByLabelText("Usuario")).toHaveValue("");
  });

  test("crear usuario envía rol y matriz de permisos", async () => {
    const { calls } = mockApi({
      "GET /me": { body: adminMe },
      "GET /admin/users": { body: users },
      "GET /admin/shares": {
        body: {
          shares: [
            {
              id: "s1",
              name: "fotos",
              kind: "folder",
              mount: "fotos",
              path: "",
              disk: null,
              contained_in: [],
              available: true,
              read_only: false,
              last_seen_at: "2026-12-06T10:00:00Z",
            },
          ],
        },
      },
      "POST /admin/users": {
        status: 201,
        body: { id: "u3", username: "eva", role: "user", created_at: "", updated_at: "", permissions: [] },
      },
    });
    renderApp("/admin/usuarios");
    fireEvent.click(await screen.findByRole("button", { name: "Nuevo usuario" }));
    fireEvent.change(screen.getByLabelText("Usuario"), { target: { value: "eva" } });
    fireEvent.change(screen.getByLabelText("Contraseña"), { target: { value: "clave-segura" } });
    fireEvent.change(screen.getByLabelText("Repite la contraseña"), { target: { value: "clave-segura" } });
    const fotos = await screen.findByRole("radiogroup", { name: "fotos" });
    fireEvent.click(within(fotos).getByRole("radio", { name: "Editar" }));
    fireEvent.click(screen.getByRole("button", { name: "Crear usuario" }));

    expect(await screen.findByText(/Usuario «eva» creado/)).toBeInTheDocument();
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      username: "eva",
      password: "clave-segura",
      role: "user",
      permissions: [{ share_id: "s1", level: "edit" }],
    });
  });
});
