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
          ],
        },
      },
    });
    renderApp("/");
    const list = await screen.findByRole("list", { name: "Carpetas compartidas" });
    const [first, second] = within(list).getAllByRole("listitem");
    expect(first).toHaveTextContent("Permiso: Editar");
    expect(first).toHaveTextContent("1,5 GB libres");
    expect(second).toHaveTextContent("Permiso: Ver");
    expect(second).toHaveTextContent("Solo lectura");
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
