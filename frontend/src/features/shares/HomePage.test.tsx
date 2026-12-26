import { screen, waitFor, within } from "@testing-library/react";
import type { Disk, Share } from "@/types/api";
import { adminMe, mockApi, renderApp, userMe } from "../../../tests/utils";

const GB = 1024 ** 3;

function share(overrides: Partial<Share> & Pick<Share, "id" | "name">): Share {
  return { access: "edit", read_only: false, free_bytes: null, ...overrides };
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
    // El h1 dice qué hay en la página, sin saludo (ADR 0027 §75); la pestaña, «Inicio».
    expect(
      await screen.findByRole("heading", { level: 1, name: "Carpetas compartidas" }),
    ).toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe("Inicio — Discodrilo"));
    // Sin franja de cifras.
    expect(screen.queryByRole("term")).not.toBeInTheDocument();

    const list = await screen.findByRole("list", { name: "Carpetas compartidas" });
    const [first, second, third] = within(list).getAllByRole("listitem");
    // Texto visible corto; el completo, en `title` y para lectores de pantalla (§77).
    expect(first).toHaveTextContent("Edición");
    expect(within(first!).getByText("Permiso: Editar")).toHaveClass("sr-only");
    expect(first).toHaveTextContent("1,5 GB libres");
    expect(within(second!).getByTitle("Permiso: Ver (montaje de solo lectura)")).toHaveTextContent(
      "Solo lectura",
    );
    // Editar sobre un montaje `ro`: «Solo lectura» en tono de aviso.
    const badge = within(third!).getByTitle("Permiso: Editar (montaje de solo lectura)");
    expect(badge).toHaveClass("text-warning");
    expect(within(first!).getByTitle("Permiso: Editar")).toHaveClass("text-accent");
    expect(within(second!).getByTitle(/Permiso: Ver/)).toHaveClass("text-muted");
    expect(second).not.toHaveTextContent("libres");
    // Cada tarjeta es un enlace (h2) al share.
    expect(within(first!).getByRole("heading", { level: 2, name: "peliculas" })).toBeInTheDocument();
    expect(within(first!).getByRole("link", { name: "peliculas" })).toHaveAttribute("href", "/s/s1/");
    expect(within(second!).getByRole("link", { name: "archivos" })).toHaveAttribute("href", "/s/s2/");
    // Icono de carpeta siempre neutro: el permiso lo dice la insignia (§73).
    const tile = (item: HTMLElement) => item.querySelector("[aria-hidden='true'].size-12");
    expect(tile(first!)).toHaveClass("text-muted");
    expect(tile(second!)).toHaveClass("text-muted");
    expect(tile(third!)).toHaveClass("text-muted");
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
    expect(
      screen.getByRole("heading", { level: 1, name: "Carpetas compartidas" }),
    ).toBeInTheDocument();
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
    expect(
      screen.getByRole("heading", { level: 1, name: "Carpetas compartidas" }),
    ).toBeInTheDocument();
  });

  const disk = (mount: string, added: Disk["added"]): Disk => ({
    mount,
    added,
    read_only: false,
    total_bytes: null,
    used_bytes: null,
    free_bytes: null,
  });

  test.each([
    ["nada pendiente", [disk("fotos", "whole"), disk("Disco E", "folders")], "¿Más carpetas? Añádelas en Ajustes."],
    ["una sin añadir", [disk("fotos", "whole"), disk("USB", "none")], "Hay 1 carpeta montada sin añadir. Añádela en Ajustes."],
    ["varias sin añadir", [disk("a", "none"), disk("b", "none")], "Hay 2 carpetas montadas sin añadir. Añádelas en Ajustes."],
  ])("con carpetas, el admin ve cómo añadir más (%s)", async (_, disks, text) => {
    mockApi({
      "GET /me": { body: adminMe },
      "GET /shares": { body: { shares: [share({ id: "s1", name: "fotos" })] } },
      "GET /admin/disks": { body: { disks } },
    });
    renderApp("/");
    const list = await screen.findByRole("list", { name: "Carpetas compartidas" });
    const hint = list.nextElementSibling as HTMLElement;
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
