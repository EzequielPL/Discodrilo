import { fireEvent, screen, within } from "@testing-library/react";
import { adminMe, mockApi, renderApp, userMe } from "../../tests/utils";

const shares = {
  shares: [
    { id: "s1", name: "Películas", access: "edit", read_only: false, free_bytes: 1000 },
    { id: "s2", name: "Archivo", access: "view", read_only: true, free_bytes: null },
  ],
};

test("el menú lateral lista las carpetas autorizadas con su enlace y el solo lectura", async () => {
  mockApi({ "GET /me": { body: userMe }, "GET /shares": { body: shares } });
  renderApp("/cuenta");
  const nav = await screen.findByRole("navigation", { name: "Principal" });
  const folders = await within(nav).findByRole("list", { name: "Carpetas" });
  expect(within(folders).getByRole("link", { name: "Películas" })).toHaveAttribute(
    "href",
    "/s/s1/",
  );
  expect(within(folders).getByRole("link", { name: "Archivo (solo lectura)" })).toHaveAttribute(
    "href",
    "/s/s2/",
  );
  // Sin rol de administrador no aparece Usuarios.
  expect(within(nav).queryByRole("link", { name: "Usuarios" })).not.toBeInTheDocument();
});

test("«Transferencias» abre el panel de subidas, aunque esté vacío, y le da el foco", async () => {
  mockApi({ "GET /me": { body: adminMe }, "GET /shares": { body: { shares: [] } } });
  renderApp("/cuenta");
  const nav = await screen.findByRole("navigation", { name: "Principal" });
  expect(within(nav).getByRole("link", { name: "Usuarios" })).toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Subidas" })).not.toBeInTheDocument();

  fireEvent.click(within(nav).getByRole("button", { name: "Transferencias" }));
  const panel = screen.getByRole("region", { name: "Subidas" });
  expect(panel).toHaveFocus();
  expect(within(panel).getByText("No hay subidas en curso.")).toBeInTheDocument();

  fireEvent.click(within(panel).getByRole("button", { name: "Cerrar el panel de subidas" }));
  expect(screen.queryByRole("region", { name: "Subidas" })).not.toBeInTheDocument();
});
