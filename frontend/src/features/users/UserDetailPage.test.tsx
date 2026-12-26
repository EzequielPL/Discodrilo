import { fireEvent, screen, waitFor, within } from "@testing-library/react";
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
    expect(screen.getByText(/la matriz de permisos no se aplica/)).toBeInTheDocument();
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Guardar permisos" })).not.toBeInTheDocument();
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
      expect(group("peliculas")).toHaveAccessibleDescription("En Disco D");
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
      expect(group("Disco D")).toHaveAccessibleDescription("Disco Incluye todas sus carpetas.");
      choose("fotos", "Ver");
      expect(group("fotos")).toHaveAccessibleDescription("En Disco E");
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

  describe("aviso «No se puede degradar al último administrador»", () => {
    const LAST_ADMIN_HINT = "No se puede degradar al último administrador.";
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
      "PATCH /admin/users/u1": apiError(409, "CONFLICT", "No se puede degradar al último administrador."),
    });
    renderApp("/admin/usuarios/u1");
    fireEvent.change(await screen.findByLabelText("Rol"), { target: { value: "user" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar datos" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "No se puede degradar al último administrador.",
    );
  });
});
