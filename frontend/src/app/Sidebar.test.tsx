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

describe("«Papelera» según el acceso (RF-8)", () => {
  test.each([
    ["solo ver", [{ access: "view", read_only: false }]],
    ["editar sobre un montaje de solo lectura", [{ access: "edit", read_only: true }]],
    ["sin carpetas", []],
  ])("oculta con %s", async (_, access) => {
    const list = access.map((item, index) => ({
      id: `s${index}`,
      name: `c${index}`,
      free_bytes: null,
      ...item,
    }));
    mockApi({ "GET /me": { body: userMe }, "GET /shares": { body: { shares: list } } });
    renderApp("/cuenta");
    const nav = await screen.findByRole("navigation", { name: "Principal" });
    await within(nav).findByRole("link", { name: "Inicio" });
    // Espera a las carpetas antes de comprobar que no aparece.
    if (list.length) await within(nav).findByRole("list", { name: "Carpetas" });
    expect(within(nav).queryByRole("link", { name: "Papelera" })).not.toBeInTheDocument();
  });

  test("visible con editar en un montaje escribible", async () => {
    mockApi({ "GET /me": { body: userMe }, "GET /shares": { body: shares } });
    renderApp("/cuenta");
    const nav = await screen.findByRole("navigation", { name: "Principal" });
    expect(await within(nav).findByRole("link", { name: "Papelera" })).toHaveAttribute(
      "href",
      "/papelera",
    );
  });
});

test("franja móvil: degradado en el borde con contenido oculto", async () => {
  mockApi({ "GET /me": { body: userMe }, "GET /shares": { body: shares } });
  const { container } = renderApp("/cuenta");
  const nav = await screen.findByRole("navigation", { name: "Principal" });
  const fade = (edge: string) => container.querySelector(`[data-fade="${edge}"]`)!;
  expect(fade("start")).toHaveAttribute("aria-hidden", "true");
  expect(fade("end")).toHaveAttribute("data-visible", "false");

  // jsdom no maqueta: se simula una franja de 300 px con 900 px de contenido.
  Object.defineProperty(nav, "clientWidth", { configurable: true, value: 300 });
  Object.defineProperty(nav, "scrollWidth", { configurable: true, value: 900 });
  fireEvent.scroll(nav);
  expect(fade("start")).toHaveAttribute("data-visible", "false");
  expect(fade("end")).toHaveAttribute("data-visible", "true");
  expect(fade("end")).toHaveClass("opacity-100", "md:hidden");

  nav.scrollLeft = 600;
  fireEvent.scroll(nav);
  expect(fade("start")).toHaveAttribute("data-visible", "true");
  expect(fade("end")).toHaveAttribute("data-visible", "false");
  expect(fade("end")).toHaveClass("opacity-0");
});
