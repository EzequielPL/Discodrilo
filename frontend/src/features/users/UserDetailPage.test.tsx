import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { adminMe, apiError, mockApi, renderApp } from "../../../tests/utils";

const shares = {
  shares: [
    { id: "s1", name: "peliculas", kind: "folder", mount: "peliculas", path: "", disk: null, contained_in: [], available: true, read_only: false, last_seen_at: "2026-12-06T10:00:00Z" },
    { id: "s2", name: "archivos", kind: "folder", mount: "Disco E", path: "archivos", disk: "Disco E", contained_in: [], available: false, read_only: true, last_seen_at: "2026-11-01T10:00:00Z" },
  ],
};

const baseUser = {
  id: "u2",
  username: "luis",
  role: "user" as const,
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-01T10:00:00Z",
  permissions: [{ share_id: "s1", level: "view" as const }],
};

describe("Admin › Usuario", () => {
  test("oculta la matriz de permisos si el usuario es admin", async () => {
    mockApi({
      "GET /me": { body: adminMe },
      "GET /admin/users/u2": { body: { ...baseUser, role: "admin", permissions: [] } },
      "GET /admin/shares": { body: shares },
    });
    renderApp("/admin/usuarios/u2");
    expect(await screen.findByRole("heading", { name: "luis" })).toBeInTheDocument();
    expect(screen.getByText(/no hace falta darles permisos/)).toBeInTheDocument();
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Guardar permisos" })).not.toBeInTheDocument();
  });

  test("la contraseña propia se cambia en Mi cuenta; la de otro se restablece aquí (§146)", async () => {
    mockApi({
      "GET /me": { body: adminMe },
      [`GET /admin/users/${adminMe.id}`]: {
        body: { ...baseUser, id: adminMe.id, username: "ana", role: "admin", permissions: [] },
      },
      "GET /admin/users/u2": { body: baseUser },
      "GET /admin/shares": { body: shares },
    });
    const { router } = renderApp(`/admin/usuarios/${adminMe.id}`);
    expect(await screen.findByRole("heading", { name: "Contraseña" })).toBeInTheDocument();
    const account = () =>
      within(screen.getByRole("main")).queryByRole("link", { name: "Mi cuenta" });
    expect(account()).toHaveAttribute("href", "/cuenta");
    expect(screen.queryByRole("button", { name: /Restablecer/ })).not.toBeInTheDocument();

    await act(() => router.navigate("/admin/usuarios/u2"));
    expect(await screen.findByRole("button", { name: /Restablecer/ })).toBeInTheDocument();
    expect(account()).not.toBeInTheDocument();
  });

  test("usuario normal: matriz con carpetas no disponibles y envío de la matriz completa", async () => {
    const { calls } = mockApi({
      "GET /me": { body: adminMe },
      "GET /admin/users/u2": { body: baseUser },
      "GET /admin/shares": { body: shares },
      "PUT /admin/users/u2/permissions": { status: 204 },
    });
    renderApp("/admin/usuarios/u2");

    const peliculas = await screen.findByRole("radiogroup", { name: "peliculas" });
    expect(within(peliculas).getByRole("radio", { name: "Ver" })).toBeChecked();
    const archivos = screen.getByRole("radiogroup", { name: "archivos" });
    expect(within(archivos).getByRole("radio", { name: "Ninguno" })).toBeChecked();
    expect(screen.getByText("No disponible")).toBeInTheDocument();

    fireEvent.click(within(archivos).getByRole("radio", { name: "Editar" }));
    fireEvent.click(screen.getByRole("button", { name: "Guardar permisos" }));
    expect(await screen.findByText("Permisos guardados.")).toBeInTheDocument();

    const put = calls.find((c) => c.method === "PUT");
    expect(put?.headers["X-CSRF-Token"]).toBe("csrf-ana");
    expect(put?.body).toEqual({
      permissions: [
        { share_id: "s1", level: "view" },
        { share_id: "s2", level: "edit" },
      ],
    });
  });

  describe("un permiso alcanza lo de dentro (ADR 0034 §12)", () => {
    const share = (id: string, name: string, extra: object = {}) => ({
      id,
      name,
      kind: "folder",
      mount: "Disco D",
      path: name,
      disk: "Disco D",
      contained_in: ["d1"],
      available: true,
      read_only: false,
      last_seen_at: "2026-12-06T10:00:00Z",
      ...extra,
    });
    const discoD = share("d1", "Disco D", { kind: "disk", path: "", disk: null, contained_in: [] });

    async function matrix(list: object[]) {
      const api = mockApi({
        "GET /me": { body: adminMe },
        "GET /admin/users/u2": { body: { ...baseUser, permissions: [] } },
        "GET /admin/shares": { body: { shares: list } },
        "PUT /admin/users/u2/permissions": { status: 204 },
      });
      renderApp("/admin/usuarios/u2");
      await screen.findByRole("list", { name: "Permisos por carpeta" });
      const group = (name: string) => screen.getByRole("radiogroup", { name });
      const choose = (name: string, level: string) =>
        fireEvent.click(within(group(name)).getByRole("radio", { name: level }));
      return { ...api, group, choose };
    }

    test("los discos van primero, con su icono, y las carpetas dicen el suyo", async () => {
      const { group } = await matrix([share("s1", "peliculas"), discoD]);
      const [disk, folder] = within(
        screen.getByRole("list", { name: "Permisos por carpeta" }),
      ).getAllByRole("listitem");
      expect(disk).toHaveTextContent("Disco D");
      expect(disk!.querySelector("[data-icon='disk']")).toBeInTheDocument();
      expect(folder!.querySelector("[data-icon='folder']")).toBeInTheDocument();
      expect(folder).toHaveTextContent("En Disco D");
      // Sin permiso no hay nada que avisar.
      expect(group("Disco D")).toHaveAccessibleDescription("Disco");
      expect(group("peliculas")).toHaveAccessibleDescription("En Disco D");
    });

    test("dar un disco avisa de lo que incluye y de quién ya entra por él", async () => {
      const { group, choose, calls } = await matrix([
        discoD,
        share("s1", "peliculas"),
        share("s2", "fotos"),
      ]);
      choose("Disco D", "Editar");
      expect(
        screen.getByText("Incluye todo lo que hay dentro, también «peliculas» y «fotos»."),
      ).toBeVisible();
      expect(group("Disco D")).toHaveAccessibleDescription(/también «peliculas» y «fotos»/);
      expect(group("peliculas")).toHaveAccessibleDescription(
        "En Disco D Ya tiene acceso por Disco D: Editar.",
      );
      // Con menos que el disco sigue valiendo el del disco; con lo mismo, sobra decirlo.
      choose("peliculas", "Ver");
      expect(group("peliculas")).toHaveAccessibleDescription(/Ya tiene acceso por Disco D: Editar/);
      choose("peliculas", "Editar");
      expect(group("peliculas")).toHaveAccessibleDescription("Antes: Ninguno En Disco D");
      // El aviso no cambia los permisos propios.
      choose("peliculas", "Ninguno");
      fireEvent.click(screen.getByRole("button", { name: "Guardar permisos" }));
      await screen.findByText("Permisos guardados.");
      expect(calls.find((call) => call.method === "PUT")?.body).toEqual({
        permissions: [
          { share_id: "d1", level: "edit" },
          { share_id: "s1", level: "none" },
          { share_id: "s2", level: "none" },
        ],
      });
    });

    test("un disco sin nada compartido dentro lo dice; una carpeta suelta no", async () => {
      const { group, choose } = await matrix([
        discoD,
        share("s1", "fotos", { disk: "Disco E", contained_in: [] }),
      ]);
      choose("Disco D", "Ver");
      expect(group("Disco D")).toHaveAccessibleDescription("Antes: Ninguno Disco Incluye todas sus carpetas.");
      choose("fotos", "Ver");
      expect(group("fotos")).toHaveAccessibleDescription("Antes: Ninguno En Disco E");
    });
  });

  describe("cambios sin guardar (ADR 0027 §112)", () => {
    async function editor(extra: Parameters<typeof mockApi>[0] = {}) {
      const api = mockApi({
        "GET /me": { body: adminMe },
        "GET /admin/users/u2": { body: baseUser },
        "GET /admin/shares": { body: shares },
        "GET /admin/users": { body: { users: [] } },
        "PUT /admin/users/u2/permissions": { status: 204 },
        ...extra,
      });
      const app = renderApp("/admin/usuarios/u2");
      const group = await screen.findByRole("radiogroup", { name: "peliculas" });
      const choose = (level: string) =>
        fireEvent.click(within(group).getByRole("radio", { name: level }));
      return { ...api, ...app, group, choose };
    }
    const bar = () => screen.queryByRole("region", { name: "Cambios sin guardar" });

    test("sin cambios no hay barra; con uno, dice qué pasará y cómo estaba", async () => {
      const { group, choose } = await editor();
      expect(bar()).not.toBeInTheDocument();
      choose("Ninguno");
      expect(bar()).toHaveTextContent("1 cambio sin guardar");
      expect(bar()).toHaveTextContent("luis dejará de ver «peliculas»");
      expect(group).toHaveAccessibleDescription("Antes: Ver");
      expect(group.closest("li")).toHaveAttribute("data-changed");
      expect(screen.getByText("1 cambio sin guardar.")).toHaveAttribute("role", "status");
      // Volver a como estaba no es un cambio.
      choose("Ver");
      expect(bar()).not.toBeInTheDocument();
      expect(group.closest("li")).not.toHaveAttribute("data-changed");
    });

    test("la barra publica el sitio que ocupa, para que los avisos no la tapen", async () => {
      const { choose } = await editor();
      const space = () => document.documentElement.style.getPropertyValue("--save-bar-space");
      choose("Ninguno");
      // jsdom no mide: solo queda el margen de la barra.
      expect(space()).toBe("16px");
      choose("Ver");
      expect(space()).toBe("0px");
    });

    test("«Descartar» vuelve a lo guardado, sin pedir nada", async () => {
      const { group, choose, calls } = await editor();
      choose("Editar");
      fireEvent.click(within(bar()!).getByRole("button", { name: "Descartar" }));
      expect(bar()).not.toBeInTheDocument();
      expect(within(group).getByRole("radio", { name: "Ver" })).toBeChecked();
      expect(screen.getByRole("form", { name: "Permisos" })).toHaveFocus();
      expect(calls.some((call) => call.method === "PUT")).toBe(false);
    });

    test("si no se pueden guardar, se dice en la barra y no se pierden", async () => {
      const { group, choose } = await editor({
        "PUT /admin/users/u2/permissions": apiError(500, "INTERNAL", "Error interno."),
      });
      choose("Editar");
      fireEvent.click(within(bar()!).getByRole("button", { name: "Guardar permisos" }));
      expect(await within(bar()!).findByRole("alert")).toHaveTextContent("Error interno.");
      expect(within(group).getByRole("radio", { name: "Editar" })).toBeChecked();
    });

    test("al salir pregunta: se puede seguir aquí o salir sin guardar, también con «Atrás»", async () => {
      const { choose, router } = await editor();
      const link = within(screen.getByRole("main")).getByRole("link", { name: "Usuarios" });
      choose("Editar");
      fireEvent.click(link);
      const dialog = await screen.findByRole("dialog", { name: "¿Salir sin guardar?" });
      expect(dialog).toHaveTextContent(
        "Los permisos de «luis» tienen 1 cambio sin guardar. Si sales ahora, se perderán.",
      );
      fireEvent.click(within(dialog).getByRole("button", { name: "Seguir aquí" }));
      await waitFor(() => expect(dialog).not.toBeInTheDocument());
      expect(bar()).toBeInTheDocument();
      expect(screen.getByTestId("location")).toHaveTextContent("/admin/usuarios/u2");

      await act(() => router.navigate("/transferencias"));
      fireEvent.click(await screen.findByRole("button", { name: "Salir sin guardar" }));
      expect(
        await screen.findByRole("heading", { level: 1, name: "Transferencias" }),
      ).toBeInTheDocument();
    });

    test("cerrar o recargar la pestaña también avisa, solo con cambios", async () => {
      const { choose } = await editor();
      const leave = () => {
        const event = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(event);
        return event.defaultPrevented;
      };
      expect(leave()).toBe(false);
      choose("Editar");
      expect(leave()).toBe(true);
      choose("Ver");
      expect(leave()).toBe(false);
    });

    describe("datos, administrador y cerrar sesión (§118)", () => {
      const save = () => screen.getByRole("button", { name: "Guardar datos" });
      const setName = (value: string) =>
        fireEvent.change(screen.getByLabelText("Usuario"), { target: { value } });
      const setRole = (value: string) =>
        fireEvent.change(screen.getByLabelText("Rol"), { target: { value } });
      const patches = (calls: { method: string }[]) =>
        calls.filter((call) => call.method === "PATCH");

      test("«Guardar datos» solo se activa si cambia el nombre o el rol", async () => {
        const { calls } = await editor();
        expect(save()).toBeDisabled();
        setName("luisa");
        expect(save()).toBeEnabled();
        setName("luis");
        expect(save()).toBeDisabled();
        setRole("admin");
        expect(save()).toBeEnabled();
        setRole("user");
        expect(save()).toBeDisabled();
        // Intro en el campo tampoco guarda ni dice que se ha guardado.
        fireEvent.submit(screen.getByLabelText("Usuario").closest("form")!);
        expect(screen.queryByText("Cambios guardados.")).not.toBeInTheDocument();
        expect(patches(calls)).toHaveLength(0);
      });

      test("«Cambios guardados.» se quita al volver a cambiar algo", async () => {
        await editor({ "PATCH /admin/users/u2": { body: { ...baseUser, username: "luisa" } } });
        setName("luisa");
        fireEvent.click(save());
        expect(await screen.findByText("Cambios guardados.")).toBeInTheDocument();
        expect(save()).toBeDisabled();
        setName("luisito");
        expect(screen.queryByText("Cambios guardados.")).not.toBeInTheDocument();
      });

      test("salir con el nombre o el rol a medias pregunta, junto con los permisos", async () => {
        const { choose } = await editor();
        const link = within(screen.getByRole("main")).getByRole("link", { name: "Usuarios" });
        setName("luisa");
        fireEvent.click(link);
        let dialog = await screen.findByRole("dialog", { name: "¿Salir sin guardar?" });
        expect(dialog).toHaveTextContent(
          "Los datos de «luis» tienen 1 cambio sin guardar. Si sales ahora, se perderán.",
        );
        fireEvent.click(within(dialog).getByRole("button", { name: "Seguir aquí" }));
        await waitFor(() => expect(dialog).not.toBeInTheDocument());

        setRole("admin");
        choose("Editar");
        fireEvent.click(link);
        dialog = await screen.findByRole("dialog", { name: "¿Salir sin guardar?" });
        expect(dialog).toHaveTextContent("Los datos de «luis» tienen 2 cambios sin guardar.");
        expect(dialog).toHaveTextContent("Los permisos de «luis» tienen 1 cambio sin guardar.");
        fireEvent.click(within(dialog).getByRole("button", { name: "Salir sin guardar" }));
        expect(await screen.findByRole("heading", { level: 1, name: "Usuarios" })).toBeInTheDocument();
      });

      test("una contraseña a medio escribir no pregunta", async () => {
        const { router } = await editor();
        fireEvent.change(screen.getByLabelText("Nueva contraseña"), { target: { value: "a medias" } });
        await act(() => router.navigate("/transferencias"));
        expect(
          await screen.findByRole("heading", { level: 1, name: "Transferencias" }),
        ).toBeInTheDocument();
      });

      test("pasar a administrador avisa si hay permisos sin guardar; seguir aquí no cambia nada", async () => {
        const admin = { ...baseUser, role: "admin", permissions: [] };
        const { choose, calls } = await editor({ "PATCH /admin/users/u2": { body: admin } });
        choose("Editar");
        setRole("admin");
        fireEvent.click(save());
        const title = { name: "¿Pasar a administrador?" };
        const dialog = screen.getByRole("dialog", title);
        expect(dialog).toHaveTextContent("Los permisos de «luis» que no has guardado se perderán.");
        fireEvent.click(within(dialog).getByRole("button", { name: "Seguir aquí" }));
        expect(screen.queryByRole("dialog", title)).not.toBeInTheDocument();
        expect(bar()).toBeInTheDocument();
        expect(patches(calls)).toHaveLength(0);

        fireEvent.click(save());
        fireEvent.click(screen.getByRole("button", { name: "Pasar a administrador" }));
        expect(await screen.findByText(/no hace falta darles permisos/)).toBeInTheDocument();
        expect(patches(calls)).toEqual([expect.objectContaining({ body: { role: "admin" } })]);
        expect(bar()).not.toBeInTheDocument();
      });

      test("si no se puede pasar a administrador, los permisos sin guardar siguen", async () => {
        const { group, choose } = await editor({
          "PATCH /admin/users/u2": apiError(500, "INTERNAL", "Error interno."),
        });
        choose("Editar");
        setRole("admin");
        fireEvent.click(save());
        fireEvent.click(screen.getByRole("button", { name: "Pasar a administrador" }));
        expect(await screen.findByText("Error interno.")).toBeInTheDocument();
        expect(within(group).getByRole("radio", { name: "Editar" })).toBeChecked();
        expect(bar()).toBeInTheDocument();
      });

      test("sin permisos pendientes, pasar a administrador no pregunta", async () => {
        const admin = { ...baseUser, role: "admin", permissions: [] };
        const { choose } = await editor({ "PATCH /admin/users/u2": { body: admin } });
        choose("Editar");
        choose("Ver");
        setRole("admin");
        fireEvent.click(save());
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        expect(await screen.findByText("Cambios guardados.")).toBeInTheDocument();
      });

      test("cerrar sesión con cambios pregunta antes; al confirmar sale sin preguntar otra vez", async () => {
        const { choose, calls } = await editor({ "POST /auth/logout": { status: 204 } });
        const logouts = () => calls.filter((call) => call.path === "/auth/logout");
        const user = screen.getByRole("button", { name: /^Usuario: / });
        choose("Editar");
        const logout = () => {
          fireEvent.click(user);
          fireEvent.click(screen.getByRole("menuitem", { name: "Cerrar sesión" }));
          return screen.getByRole("dialog", { name: "¿Cerrar sesión sin guardar?" });
        };
        let dialog = logout();
        expect(dialog).toHaveTextContent(
          "Los permisos de «luis» tienen 1 cambio sin guardar. Si cierras la sesión ahora, se perderán.",
        );
        expect(screen.queryByRole("menu")).not.toBeInTheDocument();
        fireEvent.click(within(dialog).getByRole("button", { name: "Seguir aquí" }));
        expect(dialog).not.toBeInTheDocument();
        expect(user).toHaveFocus();
        expect(bar()).toBeInTheDocument();
        expect(logouts()).toHaveLength(0);

        dialog = logout();
        fireEvent.click(within(dialog).getByRole("button", { name: "Cerrar sesión" }));
        expect(
          await screen.findByRole("heading", { name: "Bienvenido a Discodrilo" }),
        ).toBeInTheDocument();
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        expect(logouts()).toHaveLength(1);
      });
    });
  });

  test("guardar los datos deja el aviso a la vista y no pierde los permisos sin guardar", async () => {
    mockApi({
      "GET /me": { body: adminMe },
      "GET /admin/users/u2": { body: baseUser },
      "GET /admin/shares": { body: shares },
      "PATCH /admin/users/u2": {
        body: { ...baseUser, username: "luisa", updated_at: "2026-12-02T10:00:00Z" },
      },
    });
    renderApp("/admin/usuarios/u2");
    const peliculas = await screen.findByRole("radiogroup", { name: "peliculas" });
    fireEvent.click(within(peliculas).getByRole("radio", { name: "Editar" }));
    fireEvent.change(screen.getByLabelText("Usuario"), { target: { value: "luisa" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar datos" }));

    expect(await screen.findByRole("heading", { name: "luisa" })).toBeInTheDocument();
    expect(screen.getByText("Cambios guardados.")).toBeInTheDocument();
    expect(screen.getByLabelText("Usuario")).toHaveValue("luisa");
    expect(
      within(screen.getByRole("radiogroup", { name: "peliculas" })).getByRole("radio", { name: "Editar" }),
    ).toBeChecked();
  });

  describe("aviso del único administrador", () => {
    const LAST_ADMIN_HINT =
      "Es el único administrador. Nombra a otro antes de cambiarle el rol.";
    const summary = (id: string, username: string, role: "admin" | "user") => ({
      id,
      username,
      role,
      created_at: "2026-12-01T10:00:00Z",
      permissions: { view: 0, edit: 0 },
    });

    test("solo en la ficha del único administrador", async () => {
      mockApi({
        "GET /me": { body: adminMe },
        "GET /admin/users/u1": {
          body: { ...baseUser, id: "u1", username: "ana", role: "admin", permissions: [] },
        },
        "GET /admin/users": { body: { users: [summary("u1", "ana", "admin"), summary("u2", "luis", "user")] } },
        "GET /admin/shares": { body: shares },
      });
      renderApp("/admin/usuarios/u1");
      expect(await screen.findByText(LAST_ADMIN_HINT)).toBeInTheDocument();
      expect(screen.getByLabelText("Rol")).toHaveAccessibleDescription(LAST_ADMIN_HINT);
    });

    test("no en un usuario normal (ni se piden los usuarios)", async () => {
      const { calls } = mockApi({
        "GET /me": { body: adminMe },
        "GET /admin/users/u2": { body: baseUser },
        "GET /admin/users": { body: { users: [summary("u1", "ana", "admin"), summary("u2", "luis", "user")] } },
        "GET /admin/shares": { body: shares },
      });
      renderApp("/admin/usuarios/u2");
      await screen.findByRole("radiogroup", { name: "peliculas" });
      expect(screen.queryByText(LAST_ADMIN_HINT)).not.toBeInTheDocument();
      expect(calls.some((call) => call.path === "/admin/users")).toBe(false);
    });

    test("no en un administrador si hay otros", async () => {
      mockApi({
        "GET /me": { body: adminMe },
        "GET /admin/users/u1": {
          body: { ...baseUser, id: "u1", username: "ana", role: "admin", permissions: [] },
        },
        "GET /admin/users": {
          body: { users: [summary("u1", "ana", "admin"), summary("u3", "eva", "admin")] },
        },
        "GET /admin/shares": { body: shares },
      });
      const { client } = renderApp("/admin/usuarios/u1");
      await screen.findByRole("heading", { name: "ana", level: 1 });
      await waitFor(() => expect(client.getQueryState(["admin", "users"])?.status).toBe("success"));
      expect(screen.queryByText(LAST_ADMIN_HINT)).not.toBeInTheDocument();
    });
  });

  test("muestra el error 409 al degradar al último admin", async () => {
    mockApi({
      "GET /me": { body: adminMe },
      "GET /admin/users/u1": {
        body: { ...baseUser, id: "u1", username: "ana", role: "admin", permissions: [] },
      },
      "GET /admin/shares": { body: shares },
      "PATCH /admin/users/u1": apiError(409, "CONFLICT", "Es el único administrador. Nombra a otro antes de cambiarle el rol o eliminarlo."),
    });
    renderApp("/admin/usuarios/u1");
    fireEvent.change(await screen.findByLabelText("Rol"), { target: { value: "user" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar datos" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Es el único administrador. Nombra a otro antes de cambiarle el rol o eliminarlo.",
    );
  });
});
