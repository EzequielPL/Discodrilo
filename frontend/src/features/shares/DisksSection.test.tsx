import { fireEvent, screen, within } from "@testing-library/react";
import type { Disk } from "@/types/api";
import { adminMe, apiError, mockApi, renderApp, type MockReply } from "../../../tests/utils";

const GB = 1024 ** 3;

const disk = (mount: string, extra: Partial<Disk> = {}): Disk => ({
  mount,
  kind: "disk",
  disk: null,
  shared: false,
  folders: 0,
  read_only: false,
  total_bytes: null,
  used_bytes: null,
  free_bytes: null,
  low_space: false,
  ...extra,
});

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
    const disks = [
      disk("Disco E", {
        folders: 1,
        total_bytes: 200 * GB,
        used_bytes: 150 * GB,
        free_bytes: 50 * GB,
      }),
      disk("NAS", { read_only: true }),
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
  });

  test("casi lleno: con texto y con la barra, como en Inicio", async () => {
    const space = (total: number, free: number) => ({
      total_bytes: total * GB,
      used_bytes: (total - free) * GB,
      free_bytes: free * GB,
    });
    const section = await setup({
      body: { disks: [disk("Disco E", { ...space(200, 10), low_space: true }), disk("Disco F", space(4000, 200))] },
    });
    const list = await within(section).findByRole("list", { name: "Discos montados" });
    const [e, f] = within(list).getAllByRole("listitem");
    expect(within(e!).getByText("Casi lleno")).toHaveClass("text-danger");
    expect(e!.querySelector(".bg-danger")).toHaveStyle({ width: "95%" });
    // Queda el 5 %, pero son 200 GB.
    expect(f).not.toHaveTextContent("Casi lleno");
    expect(f!.querySelector(".bg-danger")).toBeNull();
  });

  test("una carpeta montada aparte solo sale si su disco no está", async () => {
    const section = await setup({
      body: {
        disks: [
          disk("Disco D", { shared: true }),
          disk("peliculas", { kind: "folder", disk: "Disco D" }),
          disk("documentos", { kind: "folder" }),
        ],
      },
    });
    const list = await within(section).findByRole("list", { name: "Discos montados" });
    const [d, documentos, ...rest] = within(list).getAllByRole("listitem");
    expect(rest).toHaveLength(0);
    expect(d).toHaveTextContent("Disco D");
    expect(d).not.toHaveTextContent("Sin añadir");
    expect(d!.querySelector("[data-icon='disk']")).toBeInTheDocument();
    expect(documentos).toHaveTextContent("documentos");
    expect(documentos).toHaveTextContent("Sin añadir");
    expect(documentos!.querySelector("[data-icon='folder']")).toBeInTheDocument();
  });

  test("«Cómo conectar otro disco o carpeta» prepara las órdenes sin pedir nada al servidor", async () => {
    const section = await setup({ body: { disks: [disk("Disco E"), disk("Suelta", { kind: "folder" })] } });
    await within(section).findByText("Disco E");
    const opener = within(section).getByRole("button", { name: "Cómo conectar otro disco o carpeta" });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole("dialog", { name: "Cómo conectar otro disco o carpeta" });
    const path = within(dialog).getByLabelText("Ruta en el servidor");
    const name = within(dialog).getByLabelText("Nombre");
    const type = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });
    const commands = () => within(dialog).queryAllByLabelText(/^(Líneas para|Orden que)/);
    expect(path).toHaveFocus();
    // Lo que ya está montado no necesita la guía.
    expect(dialog).toHaveTextContent("ya está montado (Disco E, Suelta), no necesitas esta guía");
    // Al abrirla no hay errores ni órdenes a medias.
    expect(path).toBeValid();
    expect(name).toBeValid();
    expect(commands()).toHaveLength(0);

    type(path, "D");
    expect(path).toBeValid();
    type(path, "datos/fotos");
    expect(path).toBeInvalid();
    expect(path).toHaveAccessibleDescription(/Escribe la ruta completa/);
    expect(commands()).toHaveLength(0);

    type(path, "D:\\");
    expect(path).toBeValid();
    expect(name).toHaveValue("Disco D");
    const run = () =>
      within(dialog).getByLabelText<HTMLTextAreaElement>("Orden que vuelve a crear el contenedor").value;
    const example = () => within(dialog).getByRole("group", { name: "Ejemplo de la orden" });
    expect(run()).toContain("`-v %cD:/:/shares/Disco D%c`");
    // El ejemplo lleva lo montado y lo nuevo.
    expect([...example().children].map((line) => line.textContent)).toEqual([
      "docker run -d --name discodrilo …",
      "-v '…:/data'",
      "-v '…:/shares/Disco E'",
      "-v '…:/shares/Suelta'",
      "-v 'D:/:/shares/Disco D' ← lo nuevo",
      "…",
    ]);
    expect(within(dialog).getByLabelText("Líneas para Compose")).toHaveValue(
      "      - type: bind\n        source: 'D:/'\n        target: '/shares/Disco D'",
    );
    fireEvent.click(within(dialog).getByRole("switch", { name: "Solo lectura" }));
    expect(run()).toContain("`-v %cD:/:/shares/Disco D:ro%c`");

    // El nombre del contenedor cambia todas las órdenes.
    const container = within(dialog).getByLabelText("Nombre del contenedor");
    expect(container).toHaveValue("discodrilo");
    type(container, "a b");
    expect(container).toHaveAccessibleDescription(/^Usa solo letras/);
    expect(commands()).toHaveLength(1);
    type(container, "disco2");
    expect(run()).toMatch(/docker container inspect disco2 .*--name disco2/);
    expect(within(dialog).getByLabelText("Volver al contenedor de antes")).toHaveValue(
      "docker rm -f disco2\ndocker rename disco2-anterior disco2\ndocker start disco2",
    );
    expect(within(dialog).getByLabelText("Eliminar el contenedor anterior")).toHaveValue(
      "docker rm disco2-anterior",
    );

    // El nombre escrito a mano no lo cambia la ruta, y no se puede repetir.
    type(name, "Disco E");
    expect(name).toHaveAccessibleDescription(/Ya hay un disco montado como «Disco E»/);
    expect(commands()).toHaveLength(0);
    type(name, "Cine");
    type(path, "/mnt/datos");
    expect(example()).toHaveTextContent("-v '/mnt/datos:/shares/Cine:ro'");
    type(path, "");
    expect(path).toHaveAccessibleDescription(/Escribe la ruta del disco/);
    expect(commands()).toHaveLength(0);

    fireEvent.click(within(dialog).getByRole("button", { name: "Cerrar" }));
    expect(opener).toHaveFocus();
  });

  test("sin discos montados", async () => {
    const section = await setup({ body: { disks: [] } });
    expect(await within(section).findByText("No hay discos montados.")).toBeInTheDocument();
  });

  test("un fallo no afecta a «Discos y carpetas»", async () => {
    const section = await setup(apiError(500, "INTERNAL", "Error interno."));
    expect(await within(section).findByRole("alert")).toHaveTextContent("Error interno.");
    const folders = screen.getByRole("region", { name: "Discos y carpetas" });
    expect(await within(folders).findByText("Todavía no has añadido carpetas.")).toBeInTheDocument();
  });
});
