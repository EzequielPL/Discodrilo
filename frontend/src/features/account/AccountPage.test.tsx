import { fireEvent, screen, within } from "@testing-library/react";
import { adminMe, apiError, mockApi, renderApp } from "../../../tests/utils";

const existing = {
  id: "t0",
  name: "escritorio",
  created_at: "2026-12-01T10:00:00Z",
  last_used_at: null,
};

describe("Mi cuenta › tokens MCP", () => {
  test("el secreto se muestra una vez y desaparece al cerrar", async () => {
    const created = {
      id: "t1",
      name: "portátil",
      created_at: "2026-12-06T10:00:00Z",
      last_used_at: null,
      token: "dsc_SECRETO_DE_PRUEBA",
    };
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    const { calls } = mockApi({
      "GET /me": { body: adminMe },
      "GET /me/tokens": [
        { body: { tokens: [existing] } },
        { body: { tokens: [existing, { ...created, token: undefined }] } },
      ],
      "POST /me/tokens": { status: 201, body: created },
    });
    renderApp("/cuenta");

    const list = await screen.findByRole("list", { name: "Tokens MCP" });
    expect(within(list).getByText(/Último uso: Nunca/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Nombre del nuevo token"), {
      target: { value: "portátil" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Crear token" }));

    const dialog = await screen.findByRole("dialog", { name: "Token «portátil» creado" });
    expect(within(dialog).getByLabelText("Token")).toHaveValue("dsc_SECRETO_DE_PRUEBA");
    expect(dialog).toHaveTextContent("no se volverá a mostrar");
    expect(calls.find((c) => c.method === "POST")?.headers["X-CSRF-Token"]).toBe("csrf-ana");

    // «Copiar» es la acción principal: la última y la única rellena (ADR 0027 §127).
    const actions = within(dialog).getAllByRole("button");
    expect(actions.map((button) => button.textContent)).toEqual(["Ya lo he copiado", "Copiar"]);
    expect(actions.map((button) => button.classList.contains("bg-accent"))).toEqual([false, true]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Copiar" }));
    expect(await within(dialog).findByText("Token copiado al portapapeles.")).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith("dsc_SECRETO_DE_PRUEBA");

    fireEvent.click(within(dialog).getByRole("button", { name: "Ya lo he copiado" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue("dsc_SECRETO_DE_PRUEBA")).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("dsc_SECRETO_DE_PRUEBA");
    expect(await screen.findByText("portátil")).toBeInTheDocument();
  });

  test("revocar pide confirmación y llama a DELETE", async () => {
    const { calls } = mockApi({
      "GET /me": { body: adminMe },
      "GET /me/tokens": [{ body: { tokens: [existing] } }, { body: { tokens: [] } }],
      "DELETE /me/tokens/t0": { status: 204 },
    });
    renderApp("/cuenta");
    fireEvent.click(await screen.findByRole("button", { name: "Revocar el token escritorio" }));
    const dialog = screen.getByRole("dialog", { name: "Revocar token" });
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    fireEvent.click(within(dialog).getByRole("button", { name: "Revocar" }));
    expect(await screen.findByText("Todavía no has creado ningún token.")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "DELETE" && c.path === "/me/tokens/t0")).toBe(true);
  });

  test("cambio de contraseña: muestra el error del servidor", async () => {
    mockApi({
      "GET /me": { body: adminMe },
      "GET /me/tokens": { body: { tokens: [] } },
      "PUT /me/password": apiError(400, "INVALID_INPUT", "La contraseña actual no es correcta."),
    });
    renderApp("/cuenta");
    fireEvent.change(await screen.findByLabelText("Contraseña actual"), {
      target: { value: "mala" },
    });
    fireEvent.change(screen.getByLabelText("Nueva contraseña"), { target: { value: "nueva-clave-1" } });
    fireEvent.change(screen.getByLabelText("Repite la nueva contraseña"), {
      target: { value: "nueva-clave-1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Cambiar contraseña" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "La contraseña actual no es correcta.",
    );
  });
});
