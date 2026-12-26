import { fireEvent, screen } from "@testing-library/react";
import { adminMe, apiError, mockApi, renderApp } from "../../../tests/utils";

function fill(username: string, password: string, confirm: string) {
  fireEvent.change(screen.getByLabelText("Usuario"), { target: { value: username } });
  fireEvent.change(screen.getByLabelText("Contraseña"), { target: { value: password } });
  fireEvent.change(screen.getByLabelText("Repite la contraseña"), { target: { value: confirm } });
  fireEvent.click(screen.getByRole("button", { name: "Crear administrador" }));
}

describe("Bienvenida", () => {
  test("valida usuario, longitud y confirmación sin llamar al servidor", async () => {
    const { calls } = mockApi({ "GET /setup/status": { body: { setup_required: true } } });
    renderApp("/bienvenida");
    await screen.findByRole("button", { name: "Crear administrador" });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Te damos la bienvenida");
    expect(screen.getByText(/crea la cuenta de administrador/)).toBeInTheDocument();
    expect(document.title).toBe("Bienvenida — Discodrilo");

    fill("ana garcía", "corta", "otra");
    expect(screen.getByLabelText("Usuario")).toHaveAccessibleDescription(
      expect.stringContaining("De 1 a 64 caracteres"),
    );
    expect(screen.getByLabelText("Contraseña")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("La contraseña debe tener al menos 8 caracteres.")).toBeInTheDocument();
    expect(screen.getByText("Las contraseñas no coinciden.")).toBeInTheDocument();
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(0);
  });

  test("muestra el error del servidor", async () => {
    mockApi({
      "GET /setup/status": { body: { setup_required: true } },
      "POST /setup": apiError(409, "CONFLICT", "El administrador ya existe."),
    });
    renderApp("/bienvenida");
    await screen.findByRole("button", { name: "Crear administrador" });
    fill("ana", "contraseña-larga", "contraseña-larga");
    expect(await screen.findByRole("alert")).toHaveTextContent("El administrador ya existe.");
  });

  test("al crear el admin pasa a elegir carpetas", async () => {
    const { calls } = mockApi({
      "GET /setup/status": { body: { setup_required: true } },
      "POST /setup": { status: 201, body: adminMe },
      "GET /me": { body: adminMe },
      "GET /admin/disks": { body: { disks: [] } },
    });
    renderApp("/bienvenida");
    await screen.findByRole("button", { name: "Crear administrador" });
    fill("ana", "contraseña-larga", "contraseña-larga");
    expect(await screen.findByRole("heading", { level: 1, name: "Elige tus carpetas" })).toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent("/bienvenida/carpetas");
    const setup = calls.find((c) => c.path === "/setup");
    expect(setup?.body).toEqual({ username: "ana", password: "contraseña-larga" });
  });

  test("tras el primer arranque deja de estar disponible", async () => {
    mockApi({
      "GET /setup/status": { body: { setup_required: false } },
      "GET /me": apiError(401, "UNAUTHENTICATED", "Inicia sesión."),
    });
    renderApp("/bienvenida");
    expect(await screen.findByRole("heading", { name: "Bienvenido a Discodrilo" })).toBeInTheDocument();
  });
});
