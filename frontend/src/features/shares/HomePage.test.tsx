import { screen, waitFor, within } from "@testing-library/react";
import type { Share } from "@/types/api";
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

  test("vacío para el admin sin montajes: cómo añadir carpetas, con rutas de ejemplo", async () => {
    mockApi({ "GET /me": { body: adminMe }, "GET /shares": { body: { shares: [] } } });
    renderApp("/");
    const heading = await screen.findByRole("heading", { name: "No hay carpetas montadas" });
    const empty = heading.parentElement!;
    expect(empty).toHaveTextContent(
      "Para añadir carpetas, móntalas en /shares y reinicia el contenedor. Por ejemplo:",
    );
    expect(within(empty).getByText("-v /media/fotos:/shares/fotos")).toBeVisible();
    expect(empty).toHaveTextContent("dáselo desde «Usuarios»");
    // Sin enlace a documentación: no hay una URL pública fiable.
    expect(within(empty).queryByRole("link")).not.toBeInTheDocument();
    expect(screen.queryByText(/¿Más carpetas\?/)).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 1, name: "Carpetas compartidas" }),
    ).toBeInTheDocument();
  });

  test("con carpetas, solo el admin ve cómo añadir más", async () => {
    const shares = { shares: [share({ id: "s1", name: "fotos" })] };
    mockApi({ "GET /me": { body: adminMe }, "GET /shares": { body: shares } });
    const { unmount } = renderApp("/");
    await screen.findByRole("list", { name: "Carpetas compartidas" });
    const hint = screen.getByText(/¿Más carpetas\?/);
    expect(hint).toHaveTextContent("¿Más carpetas? Móntalas en /shares y reinicia el contenedor.");
    // Línea discreta, no un aviso.
    expect(hint).toHaveClass("text-muted");
    expect(hint.closest("[role=status], [role=alert]")).toBeNull();
    unmount();

    mockApi({ "GET /me": { body: userMe }, "GET /shares": { body: shares } });
    renderApp("/");
    await screen.findByRole("list", { name: "Carpetas compartidas" });
    expect(screen.queryByText(/¿Más carpetas\?/)).not.toBeInTheDocument();
  });
});
