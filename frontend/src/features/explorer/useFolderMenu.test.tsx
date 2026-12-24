import { createEvent, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { dir, page, SHARES, sizeVirtualizer, toasts } from "../../../tests/explorer";
import { apiError, mockApi, renderApp, userMe, type MockReply } from "../../../tests/utils";

sizeVirtualizer();

const TICKET: MockReply = {
  status: 201,
  body: { archive_id: "a1", expires_at: "2026-12-24T10:05:00Z", name: "carpeta.zip" },
};

function setup(route: string, archive: MockReply = TICKET) {
  const downloads: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloads.push(this.getAttribute("href") ?? "");
  });
  const { calls } = mockApi({
    "GET /me": { body: userMe },
    "GET /shares": { body: SHARES },
    "GET /shares/s1/entries": page([dir("Documentos")]),
    "GET /shares/s2/entries": page([dir("Planos")]),
    "POST /shares/s1/folders": { status: 201, body: dir("Series") },
    "POST /shares/s1/archive": archive,
    "POST /shares/s2/archive": archive,
  });
  renderApp(route);
  return { calls, downloads };
}

function itemNames() {
  return within(screen.getByRole("menu"))
    .getAllByRole("menuitem")
    .map((item) => item.textContent);
}

function choose(name: string) {
  fireEvent.click(within(screen.getByRole("menu")).getByRole("menuitem", { name }));
}

describe("menú contextual de las carpetas fuera del listado (ADR 0027 §94)", () => {
  test("Inicio: abre y descarga la carpeta de la tarjeta; Escape devuelve el foco", async () => {
    const { calls, downloads } = setup("/");
    const list = await screen.findByRole("list", { name: "Carpetas compartidas" });
    // También sobre el resto de la tarjeta, no solo el nombre.
    const badge = within(list).getByTitle("Permiso: Ver (montaje de solo lectura)");
    expect(fireEvent.contextMenu(badge)).toBe(false);
    expect(screen.getByRole("menu")).toHaveAccessibleName("Acciones de la carpeta archivos");
    // Con `ver`, sin Nueva carpeta.
    expect(itemNames()).toEqual(["Abrir", "Descargar carpeta"]);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(within(list).getByRole("link", { name: "archivos" })).toHaveFocus();

    fireEvent.contextMenu(badge);
    choose("Descargar carpeta");
    await waitFor(() => expect(downloads).toEqual(["/api/v1/shares/s2/archive/a1"]));
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({ paths: [""] });

    fireEvent.contextMenu(badge);
    choose("Abrir");
    expect(await screen.findByRole("heading", { level: 1, name: "archivos" })).toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/s\/s2\/$/);
  });

  test("Inicio: Nueva carpeta la crea dentro de la carpeta, sin salir de Inicio", async () => {
    const { calls } = setup("/");
    const list = await screen.findByRole("list", { name: "Carpetas compartidas" });
    const link = within(list).getByRole("link", { name: "peliculas" });
    fireEvent.contextMenu(link);
    // Una carpeta compartida no se renombra, mueve ni elimina.
    expect(itemNames()).toEqual(["Abrir", "Nueva carpeta", "Descargar carpeta"]);
    choose("Nueva carpeta");
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAccessibleName("Nueva carpeta en «peliculas»");
    fireEvent.change(within(dialog).getByLabelText("Nombre de la carpeta"), {
      target: { value: "Series" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Crear" }));
    expect(
      await toasts("polite").findByText("Carpeta «Series» creada en «peliculas»."),
    ).toBeInTheDocument();
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({ path: "", name: "Series" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(link).toHaveFocus();
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/);

    // Montada en solo lectura no la ofrece, aunque el permiso sea `editar`.
    fireEvent.contextMenu(within(list).getByRole("link", { name: "copias" }));
    expect(itemNames()).toEqual(["Abrir", "Descargar carpeta"]);
  });

  test("menú lateral: crear en la carpeta abierta actualiza su listado", async () => {
    const { calls } = setup("/s/s1/");
    const nav = await screen.findByRole("navigation", { name: "Principal" });
    await screen.findByText("Documentos");
    const listings = () => calls.filter((call) => call.path.startsWith("/shares/s1/entries")).length;
    const before = listings();
    fireEvent.contextMenu(within(nav).getByRole("link", { name: "peliculas" }));
    choose("Nueva carpeta");
    fireEvent.change(screen.getByLabelText("Nombre de la carpeta"), { target: { value: "Series" } });
    fireEvent.click(screen.getByRole("button", { name: "Crear" }));
    await waitFor(() => expect(listings()).toBeGreaterThan(before));
  });

  test("menú lateral: el mismo menú; un fallo al preparar el ZIP sale como aviso", async () => {
    setup("/cuenta", apiError(403, "FORBIDDEN", "No tienes permiso."));
    const nav = await screen.findByRole("navigation", { name: "Principal" });
    fireEvent.contextMenu(await within(nav).findByRole("link", { name: "peliculas" }));
    expect(screen.getByRole("menu")).toHaveAccessibleName("Acciones de la carpeta peliculas");
    choose("Descargar carpeta");
    expect(await toasts("assertive").findByText("No tienes permiso.")).toBeInTheDocument();
  });

  test("migas: actúa sobre la carpeta de la miga", async () => {
    const { calls } = setup("/s/s1/Documentos/Facturas");
    const crumbs = await screen.findByRole("navigation", { name: "Ruta" });
    fireEvent.contextMenu(within(crumbs).getByRole("link", { name: "Documentos" }));
    choose("Descargar carpeta");
    await waitFor(() =>
      expect(calls.find((call) => call.method === "POST")?.body).toEqual({ paths: ["Documentos"] }),
    );
  });

  test("con el dedo queda la pulsación larga del sistema sobre el enlace", async () => {
    setup("/");
    const list = await screen.findByRole("list", { name: "Carpetas compartidas" });
    const link = within(list).getByRole("link", { name: "peliculas" });
    const event = createEvent.contextMenu(link);
    Object.defineProperty(event, "pointerType", { value: "touch" });
    expect(fireEvent(link, event)).toBe(true);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});
