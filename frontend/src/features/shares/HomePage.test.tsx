import { screen, waitFor, within } from "@testing-library/react";
import type { Disk, Share } from "@/types/api";
import { adminMe, mockApi, renderApp, userMe } from "../../../tests/utils";

const GB = 1024 ** 3;

function share(overrides: Partial<Share> & Pick<Share, "id" | "name">): Share {
  return {
    kind: "folder",
    access: "edit",
    read_only: false,
    free_bytes: null,
    low_space: false,
    total_bytes: null,
    disk: null,
    inside: null,
    ...overrides,
  };
}

describe("Inicio", () => {
  test("título y tarjetas con permiso, solo lectura y espacio libre", async () => {
    mockApi({
      "GET /me": { body: userMe },
      "GET /shares": {
        body: {
          shares: [
            share({ id: "s1", name: "peliculas", free_bytes: 1.5 * GB }),
            share({ id: "s2", name: "archivos", access: "view", read_only: true }),
            share({ id: "s3", name: "copias", read_only: true }),
          ],
        },
      },
    });
    renderApp("/");
    // Sin saludo (ADR 0027 §75); la pestaña dice lo mismo que el h1.
    expect(await screen.findByRole("heading", { level: 1, name: "Inicio" })).toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe("Inicio — Discodrilo"));
    // Sin franja de cifras.
    expect(screen.queryByRole("term")).not.toBeInTheDocument();

    const list = await screen.findByRole("list", { name: "Carpetas compartidas" });
    // Sin discos no hay sección de discos.
    expect(screen.getByRole("heading", { level: 2, name: "Carpetas" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 2, name: "Discos" })).not.toBeInTheDocument();
    const [first, second, third] = within(list).getAllByRole("listitem");
    // Lo normal (poder editar) no lleva insignia; las demás, con el texto completo en
    // `title` y para lectores de pantalla (§77 y §115).
    expect(within(first!).queryByTitle(/^Permiso/)).not.toBeInTheDocument();
    expect(within(second!).getByText("Permiso: Ver (montaje de solo lectura)")).toHaveClass("sr-only");
    expect(first).toHaveTextContent("1,5 GB libres");
    expect(within(second!).getByTitle("Permiso: Ver (montaje de solo lectura)")).toHaveTextContent(
      "Solo lectura",
    );
    // Editar sobre un montaje `ro`: «Solo lectura» en tono de aviso.
    const badge = within(third!).getByTitle("Permiso: Editar (montaje de solo lectura)");
    expect(badge).toHaveClass("text-warning");
    expect(within(second!).getByTitle(/Permiso: Ver/)).toHaveClass("text-muted");
    expect(second).not.toHaveTextContent("libres");
    // Cada tarjeta es un enlace (h3) al share.
    expect(within(first!).getByRole("heading", { level: 3, name: "peliculas" })).toBeInTheDocument();
    expect(within(first!).getByRole("link", { name: "peliculas" })).toHaveAttribute("href", "/s/s1/");
    expect(within(second!).getByRole("link", { name: "archivos" })).toHaveAttribute("href", "/s/s2/");
    // Icono de carpeta siempre neutro: el permiso lo dice la insignia (§73).
    const tile = (item: HTMLElement) => item.querySelector("[aria-hidden='true'].size-12");
    expect(tile(first!)).toHaveClass("text-muted");
    expect(tile(second!)).toHaveClass("text-muted");
    expect(tile(third!)).toHaveClass("text-muted");
    // El mismo dibujo que en el explorador, también en solo lectura (§137).
    for (const item of [first!, second!, third!]) {
      expect(tile(item)!.querySelector("[data-icon='folder']")).not.toBeNull();
    }
  });

  test("solo ver: la tarjeta dice el espacio libre del share", async () => {
    mockApi({
      "GET /me": { body: userMe },
      "GET /shares": {
        body: { shares: [share({ id: "s1", name: "fotos", access: "view", free_bytes: 5 * GB })] },
      },
    });
    renderApp("/");
    const list = await screen.findByRole("list", { name: "Carpetas compartidas" });
    const item = within(list).getByRole("listitem");
    expect(item).toHaveTextContent("Solo ver");
    expect(item).toHaveTextContent("5 GB libres");
  });

  test("vacío para un usuario sin carpetas asignadas", async () => {
    mockApi({ "GET /me": { body: userMe }, "GET /shares": { body: { shares: [] } } });
    renderApp("/");
    expect(
      await screen.findByRole("heading", { name: "Todavía no tienes acceso a ninguna carpeta" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Pide al administrador que te dé acceso.")).toBeVisible();
    // Nada de montajes: eso solo lo puede hacer el admin.
    expect(screen.queryByText(/\/shares/)).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Inicio" })).toBeInTheDocument();
  });

  test("vacío para el admin sin carpetas añadidas, con enlace a Ajustes", async () => {
    mockApi({ "GET /me": { body: adminMe }, "GET /shares": { body: { shares: [] } } });
    renderApp("/");
    const heading = await screen.findByRole("heading", { name: "Todavía no has añadido carpetas" });
    const empty = heading.parentElement!;
    expect(empty).toHaveTextContent("Elige qué discos o carpetas quieres ver en Discodrilo.");
    expect(within(empty).getByRole("link", { name: "Añadir carpeta" })).toHaveAttribute(
      "href",
      "/admin/ajustes",
    );
    expect(screen.queryByText(/¿Más carpetas\?/)).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Inicio" })).toBeInTheDocument();
  });

  describe("discos y carpetas (ADR 0034 §11)", () => {
    async function home(shares: Share[]) {
      mockApi({ "GET /me": { body: userMe }, "GET /shares": { body: { shares } } });
      renderApp("/");
      await screen.findAllByRole("list", { name: /compartid[oa]s$/ });
    }
    const cards = (name: string) =>
      within(screen.getByRole("list", { name })).getAllByRole("listitem");
    const discoD = share({
      id: "d1",
      name: "Disco D",
      kind: "disk",
      free_bytes: 500 * GB,
      total_bytes: 2000 * GB,
    });

    test("los discos van aparte, con su barra y su espacio", async () => {
      await home([
        share({ id: "s1", name: "fotos" }),
        discoD,
        share({
          id: "d2",
          name: "Disco E",
          kind: "disk",
          access: "view",
          free_bytes: 9 * GB,
          low_space: true,
          total_bytes: 100 * GB,
        }),
        share({ id: "d3", name: "NAS", kind: "disk" }),
      ]);
      const titles = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
      expect(titles).toEqual(["Discos", "Carpetas"]);
      const [d, e, nas] = cards("Discos compartidos");
      expect(within(d!).getByRole("heading", { level: 3, name: "Disco D" })).toBeInTheDocument();
      expect(within(d!).getByRole("link", { name: "Disco D" })).toHaveAttribute("href", "/s/d1/");
      expect(within(d!).queryByTitle(/^Permiso/)).not.toBeInTheDocument();
      expect(within(e!).getByTitle("Permiso: Ver")).toBeInTheDocument();
      expect(d!.querySelector("[data-icon='disk']")).toHaveClass("text-muted");
      expect(d).toHaveTextContent("500 GB libres de 2 TB");
      expect(d).not.toHaveTextContent("Casi lleno");
      expect(within(d!).getByTestId("barra-disco").firstElementChild).toHaveStyle({ width: "75%" });
      // Casi lleno: con texto, no solo con el color.
      expect(e).toHaveTextContent("9 GB libres de 100 GB");
      expect(within(e!).getByText("Casi lleno")).toHaveClass("text-danger");
      expect(within(e!).getByTestId("barra-disco").firstElementChild).toHaveClass("bg-danger");
      // Sin cifras no se inventa nada.
      expect(within(nas!).queryByTestId("barra-disco")).not.toBeInTheDocument();
      expect(nas).not.toHaveTextContent(/libres|Casi lleno/);
      expect(cards("Carpetas compartidas")).toHaveLength(1);
    });

    test("solo con discos no hay sección de carpetas", async () => {
      await home([discoD]);
      expect(screen.queryByRole("heading", { level: 2, name: "Carpetas" })).toBeNull();
      expect(screen.queryByRole("list", { name: "Carpetas compartidas" })).toBeNull();
    });

    test("si queda poco lo decide el servidor, no las cifras", async () => {
      await home([{ ...discoD, free_bytes: 5 * GB }]);
      const [d] = cards("Discos compartidos");
      expect(d).not.toHaveTextContent("Casi lleno");
      expect(within(d!).getByTestId("barra-disco").firstElementChild).toHaveClass("bg-accent");
    });

    test("una carpeta dice su disco, y el espacio solo si no se ve ya en él", async () => {
      await home([
        discoD,
        share({
          id: "s1",
          name: "peliculas",
          disk: "Disco D",
          free_bytes: 500 * GB,
          inside: { share_id: "d1", path: "peliculas" },
        }),
        share({ id: "s2", name: "fotos", disk: "Disco E", free_bytes: 5 * GB, low_space: true }),
        share({ id: "s3", name: "musica", disk: "Disco F", free_bytes: 30 * GB }),
        share({ id: "s4", name: "NAS", free_bytes: 80 * GB }),
      ]);
      const [peliculas, fotos, musica, nas] = cards("Carpetas compartidas");
      expect(peliculas).toHaveTextContent("En Disco D");
      expect(peliculas).not.toHaveTextContent("libres");
      // Con poco, se avisa con texto, no solo con el color (ADR 0027 §104).
      expect(fotos).toHaveTextContent("En Disco E · Poco espacio: 5 GB libres");
      expect(within(fotos!).getByText("Poco espacio: 5 GB libres")).toHaveClass("text-danger");
      expect(musica).toHaveTextContent("En Disco F · 30 GB libres");
      expect(nas).toHaveTextContent(/80 GB libres$/);
      expect(nas).not.toHaveTextContent("·");
    });
  });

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
  const folder = (mount: string, extra: Partial<Disk> = {}) => disk(mount, { kind: "folder", ...extra });
  const whole = { shared: true };

  test.each([
    ["nada pendiente", [folder("fotos", whole), disk("Disco E", { folders: 1 })], "¿Más carpetas? Añádelas en Ajustes."],
    ["una sin añadir", [folder("fotos", whole), folder("USB")], "Hay 1 carpeta montada sin añadir. Añádela en Ajustes."],
    ["varias sin añadir", [folder("a"), folder("b")], "Hay 2 carpetas montadas sin añadir. Añádelas en Ajustes."],
    ["un disco sin añadir", [disk("a"), folder("b", whole)], "Hay 1 disco sin añadir. Añádelo en Ajustes."],
    ["discos y carpetas", [disk("a"), folder("b"), disk("c")], "Hay 3 discos y carpetas sin añadir. Añádelos en Ajustes."],
    [
      "una carpeta cuyo disco ya se comparte entero",
      [disk("Disco D", whole), folder("peliculas", { disk: "Disco D" })],
      "¿Más carpetas? Añádelas en Ajustes.",
    ],
    [
      "una carpeta cuyo disco no se comparte entero",
      [disk("Disco D", { folders: 1 }), folder("peliculas", { disk: "Disco D" })],
      "Hay 1 carpeta montada sin añadir. Añádela en Ajustes.",
    ],
  ])("con carpetas, el admin ve cómo añadir más (%s)", async (_, disks, text) => {
    mockApi({
      "GET /me": { body: adminMe },
      "GET /shares": { body: { shares: [share({ id: "s1", name: "fotos" })] } },
      "GET /admin/disks": { body: { disks } },
    });
    renderApp("/");
    await screen.findByRole("list", { name: "Carpetas compartidas" });
    const hint = screen.getByText(/en\s*\.$/);
    await waitFor(() => expect(hint).toHaveTextContent(text));
    expect(within(hint).getByRole("link", { name: "Ajustes" })).toHaveAttribute(
      "href",
      "/admin/ajustes",
    );
    // Línea discreta, no un aviso.
    expect(hint).toHaveClass("text-muted");
    expect(hint.closest("[role=status], [role=alert]")).toBeNull();
  });

  test("un usuario ni ve cómo añadir carpetas ni pide los discos", async () => {
    const { calls } = mockApi({
      "GET /me": { body: userMe },
      "GET /shares": { body: { shares: [share({ id: "s1", name: "fotos" })] } },
    });
    renderApp("/");
    await screen.findByRole("list", { name: "Carpetas compartidas" });
    expect(screen.queryByText(/¿Más carpetas\?/)).not.toBeInTheDocument();
    expect(calls.some((call) => call.path.startsWith("/admin"))).toBe(false);
  });
});
