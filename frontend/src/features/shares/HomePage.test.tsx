import { screen, within } from "@testing-library/react";
import { adminMe, mockApi, renderApp, userMe } from "../../../tests/utils";

describe("Inicio", () => {
  test("tarjetas con permiso, solo lectura y espacio libre", async () => {
    mockApi({
      "GET /me": { body: userMe },
      "GET /shares": {
        body: {
          shares: [
            { id: "s1", name: "peliculas", access: "edit", read_only: false, free_bytes: 1610612736 },
            { id: "s2", name: "archivos", access: "view", read_only: true, free_bytes: null },
            { id: "s3", name: "copias", access: "edit", read_only: true, free_bytes: null },
          ],
        },
      },
    });
    renderApp("/");
    const list = await screen.findByRole("list", { name: "Carpetas compartidas" });
    const [first, second, third] = within(list).getAllByRole("listitem");
    expect(first).toHaveTextContent("Permiso: Editar");
    expect(first).not.toHaveTextContent("solo lectura");
    expect(first).toHaveTextContent("1,5 GB libres");
    expect(second).toHaveTextContent("Permiso: Ver (montaje de solo lectura)");
    // Editar sobre un montaje `ro`: se explica en la misma insignia, en tono de aviso.
    const badge = within(third!).getByText("Permiso: Editar (montaje de solo lectura)");
    expect(badge).toHaveClass("text-warning");
    expect(within(first!).getByText("Permiso: Editar")).toHaveClass("text-accent");
    expect(within(second!).getByText(/Permiso: Ver/)).toHaveClass("text-muted");
    expect(second).not.toHaveTextContent("libres");
    expect(within(first!).getByRole("link", { name: "peliculas" })).toHaveAttribute("href", "/s/s1/");
    expect(within(second!).getByRole("link", { name: "archivos" })).toHaveAttribute("href", "/s/s2/");
  });

  test("vacío para un usuario sin carpetas asignadas", async () => {
    mockApi({ "GET /me": { body: userMe }, "GET /shares": { body: { shares: [] } } });
    renderApp("/");
    expect(
      await screen.findByRole("heading", { name: "No tienes carpetas asignadas" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Pide a un administrador que te dé acceso a alguna carpeta.")).toBeVisible();
  });

  test("vacío para el admin sin montajes", async () => {
    mockApi({ "GET /me": { body: adminMe }, "GET /shares": { body: { shares: [] } } });
    renderApp("/");
    expect(await screen.findByRole("heading", { name: "No hay carpetas montadas" })).toBeInTheDocument();
    expect(screen.getByText("/shares")).toBeVisible();
  });
});
