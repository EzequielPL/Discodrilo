import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { adminMe, apiError, mockApi, renderApp } from "../../../tests/utils";

function fillAndSubmit(username = "ana", password = "contraseña") {
  fireEvent.change(screen.getByLabelText("Usuario"), { target: { value: username } });
  fireEvent.change(screen.getByLabelText("Contraseña"), { target: { value: password } });
  fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
}

describe("Login", () => {
  test("pantalla: un único h1, marca, texto, landmarks y panel decorativo oculto", async () => {
    mockApi({});
    const { container } = renderApp("/login");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Bienvenido a Discodrilo");
    expect(screen.getByText("Entra con tu usuario y contraseña.")).toBeInTheDocument();
    expect(within(screen.getByRole("banner")).getByRole("img", { name: "discodrilo" })).toBeInTheDocument();
    expect(within(screen.getByRole("main")).getByRole("button", { name: "Entrar" })).toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe("Iniciar sesión — Discodrilo"));
    // La ilustración es SVG en línea (sin recursos externos) y no se anuncia.
    const art = container.querySelector("svg[viewBox='0 0 420 380']");
    expect(art?.closest("[aria-hidden='true']")).not.toBeNull();
    expect(art?.querySelector("image, text")).toBeNull();
  });

  test("muestra el mensaje de error del servidor", async () => {
    mockApi({
      "POST /auth/login": apiError(401, "UNAUTHENTICATED", "Usuario o contraseña incorrectos."),
    });
    renderApp("/login");
    fillAndSubmit();
    expect(await screen.findByRole("alert")).toHaveTextContent("Usuario o contraseña incorrectos.");
  });

  test("pide los campos vacíos sin llamar al servidor", () => {
    const { calls } = mockApi({});
    renderApp("/login");
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    expect(screen.getByText("Escribe tu nombre de usuario.")).toBeInTheDocument();
    expect(screen.getByText("Escribe tu contraseña.")).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });

  test("bloqueo: cuenta atrás desde Retry-After y botón deshabilitado hasta 0", async () => {
    mockApi({
      "POST /auth/login": {
        ...apiError(429, "LOGIN_LOCKED", "Demasiados intentos fallidos."),
        headers: { "Retry-After": "1" },
      },
    });
    renderApp("/login");
    fillAndSubmit();

    expect(await screen.findByRole("alert")).toHaveTextContent("Demasiados intentos fallidos.");
    // El mensaje del servidor solo se anuncia; a la vista, una línea con el motivo y la cuenta.
    expect(screen.getByRole("alert")).toHaveClass("sr-only");
    expect(screen.getByText(/Podrás volver a intentarlo en/)).toHaveTextContent(
      "Demasiados intentos. Podrás volver a intentarlo en 1 s.",
    );
    const submit = screen.getByRole("button", { name: "Entrar" });
    expect(submit).toBeDisabled();

    await waitFor(() => expect(submit).toBeEnabled(), { timeout: 2500 });
    expect(screen.queryByText(/Podrás volver a intentarlo en/)).not.toBeInTheDocument();
  });

  test("tras entrar vuelve a la ruta de ?next", async () => {
    const { calls } = mockApi({
      "POST /auth/login": { body: adminMe },
      "GET /me": { body: adminMe },
      "GET /me/tokens": { body: { tokens: [] } },
    });
    renderApp("/login?next=%2Fcuenta");
    fillAndSubmit();
    expect(await screen.findByRole("heading", { name: "Mi cuenta" })).toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe("Mi cuenta — Discodrilo"));
    expect(screen.getByTestId("location")).toHaveTextContent("/cuenta");
    expect(calls[0]?.headers["X-CSRF-Token"]).toBe("1");
  });

  test("ignora un ?next externo y va a Inicio", async () => {
    mockApi({
      "POST /auth/login": { body: adminMe },
      "GET /me": { body: adminMe },
      "GET /shares": { body: { shares: [] } },
    });
    renderApp("/login?next=%2F%2Fevil.example");
    fillAndSubmit();
    expect(await screen.findByRole("heading", { level: 1, name: "Inicio" })).toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe("Inicio — Discodrilo"));
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/);
  });

  test("antes del primer arranque redirige a la bienvenida", async () => {
    mockApi({
      "POST /auth/login": apiError(409, "SETUP_REQUIRED", "Falta crear el administrador."),
      "GET /setup/status": { body: { setup_required: true } },
    });
    renderApp("/login");
    fillAndSubmit();
    expect(await screen.findByRole("button", { name: "Crear administrador" })).toBeInTheDocument();
  });
});
