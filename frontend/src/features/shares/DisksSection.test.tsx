import { screen, within } from "@testing-library/react";
import type { Disk } from "@/types/api";
import { adminMe, apiError, mockApi, renderApp, type MockReply } from "../../../tests/utils";

const GB = 1024 ** 3;

async function setup(disks: MockReply) {
  mockApi({
    "GET /me": { body: adminMe },
    "GET /shares": { body: { shares: [] } },
    "GET /admin/shares": { body: { shares: [] } },
    "GET /admin/updates": apiError(503, "UPDATE_CHECK_FAILED", "Sin datos."),
    "GET /admin/disks": disks,
  });
  renderApp("/admin/ajustes");
  return screen.findByRole("region", { name: "Discos" });
}

describe("Ajustes › Discos", () => {
  test("espacio, solo lectura y cuáles están sin añadir", async () => {
    const disks: Disk[] = [
      {
        mount: "Disco E",
        added: "folders",
        read_only: false,
        total_bytes: 200 * GB,
        used_bytes: 150 * GB,
        free_bytes: 50 * GB,
      },
      {
        mount: "NAS",
        added: "none",
        read_only: true,
        total_bytes: null,
        used_bytes: null,
        free_bytes: null,
      },
    ];
    const section = await setup({ body: { disks } });
    const list = await within(section).findByRole("list", { name: "Discos montados" });
    const [e, nas] = within(list).getAllByRole("listitem");
    expect(e).toHaveTextContent("50 GB libres de 200 GB");
    expect(e).toHaveTextContent("150 GB usados");
    expect(e!.querySelector(".bg-accent")).toHaveStyle({ width: "75%" });
    expect(e).not.toHaveTextContent("Sin añadir");
    expect(nas).toHaveTextContent("Solo lectura");
    expect(nas).toHaveTextContent("Sin añadir");
    // Sin cifras no se inventa una barra.
    expect(nas).toHaveTextContent("Espacio desconocido");
    expect(nas!.querySelector(".bg-accent")).toBeNull();
    expect(section).toHaveTextContent("¿Falta un disco? Móntalo en /shares y recrea el contenedor.");
  });

  test("sin discos montados", async () => {
    const section = await setup({ body: { disks: [] } });
    expect(await within(section).findByText("No hay discos montados.")).toBeInTheDocument();
  });

  test("un fallo no afecta a «Carpetas»", async () => {
    const section = await setup(apiError(500, "INTERNAL", "Error interno."));
    expect(await within(section).findByRole("alert")).toHaveTextContent("Error interno.");
    const folders = screen.getByRole("region", { name: "Carpetas" });
    expect(await within(folders).findByText("Todavía no has añadido carpetas.")).toBeInTheDocument();
  });
});
