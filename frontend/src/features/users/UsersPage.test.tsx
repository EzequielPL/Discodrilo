import { fireEvent, screen, waitFor, within } from "@testing-library/react";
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
    expect(rows[2]).toHaveTextContent("Ver: 2 · Editar: 1");
    await waitFor(() => expect(document.title).toBe("Usuarios — Discodrilo"));
  });

  test("borrar muestra el error 409 del último admin", async () => {
    mockApi({
      "GET /me": { body: adminMe },
      "GET /admin/users": { body: users },
      "DELETE /admin/users/u1": apiError(409, "CONFLICT", "No se puede borrar al último administrador."),
    });
    renderApp("/admin/usuarios");
    fireEvent.click(await screen.findByRole("button", { name: "Borrar el usuario ana" }));
    const dialog = screen.getByRole("dialog", { name: "Borrar usuario" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Borrar" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "No se puede borrar al último administrador.",
    );
  });

  test("crear usuario envía rol y matriz de permisos", async () => {
    const { calls } = mockApi({
      "GET /me": { body: adminMe },
      "GET /admin/users": { body: users },
      "GET /admin/shares": {
        body: {
          shares: [{ id: "s1", name: "fotos", available: true, read_only: false, last_seen_at: "2026-12-06T10:00:00Z" }],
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
