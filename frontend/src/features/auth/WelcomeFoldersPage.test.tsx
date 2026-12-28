import { fireEvent, screen, waitFor } from "@testing-library/react";
import type { Disk } from "@/types/api";
import { adminMe, mockApi, renderApp, userMe } from "../../../tests/utils";

const DISK: Disk = {
  mount: "Disco E",
  kind: "disk",
  disk: null,
  shared: false,
  folders: 0,
  read_only: false,
  total_bytes: null,
  used_bytes: null,
  free_bytes: null,
  low_space: false,
};

const location = () => screen.getByTestId("location").textContent;

describe("Bienvenida › carpetas", () => {
  test("se puede saltar", async () => {
    mockApi({
      "GET /me": { body: adminMe },
      "GET /shares": { body: { shares: [] } },
      "GET /admin/disks": { body: { disks: [DISK] } },
    });
    renderApp("/bienvenida/carpetas");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Elige tus carpetas" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ahora no" }));
    expect(
      await screen.findByRole("heading", { name: "Todavía no has añadido carpetas" }),
    ).toBeInTheDocument();
  });

  test("tras añadir una lo confirma y «Ahora no» pasa a «Continuar»", async () => {
    let added = false;
    mockApi({
      "GET /me": { body: adminMe },
      "GET /shares": { body: { shares: [] } },
      "GET /admin/disks": () => ({
        body: { disks: [{ ...DISK, shared: added }] },
      }),
      "GET /admin/folders": {
        body: { mount: "Disco E", path: "", status: "available", truncated: false, folders: [] },
      },
      "POST /admin/shares": () => {
        added = true;
        return { status: 201, body: { id: "s1", name: "Disco E" } };
      },
    });
    renderApp("/bienvenida/carpetas");
    fireEvent.click(await screen.findByRole("button", { name: "Disco E" }));
    const add = screen.getByRole("button", { name: "Añadir «Disco E»" });
    await waitFor(() => expect(add).toBeEnabled());
    fireEvent.click(add);
    expect(
      await screen.findByText("Se añadió «Disco E». Da acceso desde «Usuarios»."),
    ).toBeInTheDocument();
    // Vuelve a la lista de discos, por si se quiere añadir otra.
    await waitFor(() => expect(screen.getByRole("button", { name: /Ya añadido/ })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
    await waitFor(() => expect(location()).toBe("/"));
  });

  test.each([
    ["un disco entero", { shared: true }],
    ["una de sus carpetas", { folders: 1 }],
  ])("con %s ya añadido, al volver también dice «Continuar»", async (_, extra) => {
    mockApi({
      "GET /me": { body: adminMe },
      "GET /shares": { body: { shares: [] } },
      "GET /admin/disks": { body: { disks: [{ ...DISK, ...extra }] } },
    });
    renderApp("/bienvenida/carpetas");
    expect(await screen.findByRole("button", { name: "Continuar" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ahora no" })).toBeNull();
  });

  test("un usuario no entra", async () => {
    mockApi({ "GET /me": { body: userMe }, "GET /shares": { body: { shares: [] } } });
    renderApp("/bienvenida/carpetas");
    await waitFor(() => expect(location()).toBe("/"));
    expect(screen.queryByRole("heading", { name: "Elige tus carpetas" })).toBeNull();
  });
});
