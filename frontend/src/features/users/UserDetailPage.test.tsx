import { fireEvent, screen, within } from "@testing-library/react";
import { adminMe, apiError, mockApi, renderApp } from "../../../tests/utils";

const shares = {
  shares: [
    { id: "s1", name: "peliculas", available: true, read_only: false, last_seen_at: "2026-12-06T10:00:00Z" },
    { id: "s2", name: "archivos", available: false, read_only: true, last_seen_at: "2026-11-01T10:00:00Z" },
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

  test("usuario normal: matriz con carpetas no montadas y envío de la matriz completa", async () => {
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
    expect(screen.getByText("No montada")).toBeInTheDocument();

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
