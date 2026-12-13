import { screen, waitFor, within } from "@testing-library/react";
import type { Share } from "@/types/api";
import { adminMe, mockApi, renderApp, userMe } from "../../../tests/utils";
import { homeSummary } from "./HomePage";

const GB = 1024 ** 3;

function share(overrides: Partial<Share> & Pick<Share, "id" | "name">): Share {
  return { access: "edit", read_only: false, free_bytes: null, ...overrides };
}

/** Cifras de la franja: pares «etiqueta → cifra» de la lista de definiciones. */
function stats(): Record<string, string> {
  const welcome = screen.getByRole("region", { name: /^Hola, / });
  const terms = within(welcome).queryAllByRole("term");
  return Object.fromEntries(
    terms.map((term) => [term.textContent ?? "", term.nextElementSibling?.textContent ?? ""]),
  );
}

/** La ilustración de la franja lleva la flecha de subir (trazo `accent`). */
function uploadArrow(): Element | null {
  const welcome = screen.getByRole("region", { name: /^Hola, / });
  return welcome.querySelector("svg .stroke-accent");
}

describe("Inicio", () => {
  test("saludo, cifras y tarjetas con permiso, solo lectura y espacio libre", async () => {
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
    // El saludo es el h1; la pestaña sigue llamándose «Inicio».
    expect(await screen.findByRole("heading", { level: 1, name: "Hola, luis" })).toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe("Inicio — Discodrilo"));

    const list = await screen.findByRole("list", { name: "Carpetas compartidas" });
    // Editar sobre `ro` no cuenta como «con permiso de editar»: no se puede escribir.
    expect(stats()).toEqual({
      "carpetas compartidas": "3",
      "con permiso de editar": "1",
      "libres para subir": "1,5 GB",
    });
    // Puede subir a algún share: la ilustración lleva la flecha de subir.
    expect(uploadArrow()).not.toBeNull();

    const [first, second, third] = within(list).getAllByRole("listitem");
    expect(first).toHaveTextContent("Permiso: Editar");
    expect(first).not.toHaveTextContent("solo lectura");
    expect(first).toHaveTextContent("1,5 GB libres");
    expect(second).toHaveTextContent("Permiso: Ver (montaje de solo lectura)");
    // Editar sobre un montaje `ro`: se explica en la misma insignia, en tono de aviso.
    const badge = within(third!).getByText("Permiso: Editar (montaje de solo lectura)");
    expect(badge).toHaveClass("text-warning");
    expect(within(first!).getByText("Permiso: Editar")).toHaveClass("text-accent");
    expect(within(second!).getByText(/Permiso: Ver/)).toHaveClass("text-muted");
    expect(second).not.toHaveTextContent("libres");
    // Cada tarjeta es un enlace (h2) al share.
    expect(within(first!).getByRole("heading", { level: 2, name: "peliculas" })).toBeInTheDocument();
    expect(within(first!).getByRole("link", { name: "peliculas" })).toHaveAttribute("href", "/s/s1/");
    expect(within(second!).getByRole("link", { name: "archivos" })).toHaveAttribute("href", "/s/s2/");
    // Icono de carpeta: acento si se puede escribir; neutro si ver o `ro`.
    const tile = (item: HTMLElement) => item.querySelector("[aria-hidden='true'].size-12");
    expect(tile(first!)).toHaveClass("text-accent");
    expect(tile(second!)).toHaveClass("text-muted");
    expect(tile(third!)).toHaveClass("text-muted");
  });

  test("con una sola carpeta, cifras en singular", async () => {
    mockApi({
      "GET /me": { body: userMe },
      "GET /shares": { body: { shares: [share({ id: "s1", name: "documentos", free_bytes: 200 * GB })] } },
    });
    renderApp("/");
    await screen.findByRole("list", { name: "Carpetas compartidas" });
    expect(stats()).toEqual({
      "carpeta compartida": "1",
      "con permiso de editar": "1",
      "libres para subir": "200 GB",
    });
  });

  test("solo ver: sin espacio para subir en el resumen", async () => {
    mockApi({
      "GET /me": { body: userMe },
      "GET /shares": {
        body: { shares: [share({ id: "s1", name: "fotos", access: "view", free_bytes: 5 * GB })] },
      },
    });
    renderApp("/");
    const list = await screen.findByRole("list", { name: "Carpetas compartidas" });
    expect(stats()).toEqual({ "carpeta compartida": "1", "con permiso de editar": "0" });
    // No puede subir a ningún sitio: ilustración sin flecha de subir (ADR 0027 §60).
    expect(uploadArrow()).toBeNull();
    // La tarjeta sí dice el espacio libre del share.
    expect(within(list).getByRole("listitem")).toHaveTextContent("5 GB libres");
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
    // Solo el saludo como título: sin franja, cifras ni ilustración de subir (ADR 0027 §60).
    expect(screen.getByRole("heading", { level: 1, name: "Hola, luis" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /^Hola, / })).not.toBeInTheDocument();
    expect(screen.queryByRole("term")).not.toBeInTheDocument();
    expect(document.querySelector("svg .stroke-accent")).toBeNull();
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
    expect(screen.getByRole("heading", { level: 1, name: "Hola, ana" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /^Hola, / })).not.toBeInTheDocument();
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

describe("Inicio › resumen", () => {
  test("el espacio libre no se suma: mismo disco, una cifra; discos distintos, «hasta» el mayor", () => {
    const sameDisk = [
      share({ id: "a", name: "a", free_bytes: 100 * GB }),
      share({ id: "b", name: "b", free_bytes: 100 * GB + 3 }),
    ];
    expect(homeSummary(sameDisk)).toEqual({
      shares: 2,
      writable: 2,
      free: { bytes: 100 * GB + 3, upTo: false },
    });
    const twoDisks = [
      share({ id: "a", name: "a", free_bytes: 100 * GB }),
      share({ id: "b", name: "b", free_bytes: 2048 * GB }),
      // Ni `ro` ni solo ver cuentan para «libres para subir».
      share({ id: "c", name: "c", read_only: true, free_bytes: 9000 * GB }),
      share({ id: "d", name: "d", access: "view", free_bytes: 9000 * GB }),
    ];
    expect(homeSummary(twoDisks)).toEqual({
      shares: 4,
      writable: 2,
      free: { bytes: 2048 * GB, upTo: true },
    });
    // Desconocido en todos: no hay cifra.
    expect(homeSummary([share({ id: "a", name: "a" })]).free).toBeNull();
  });

  test("con discos distintos se muestra «Hasta X»", async () => {
    mockApi({
      "GET /me": { body: userMe },
      "GET /shares": {
        body: {
          shares: [
            share({ id: "s1", name: "a", free_bytes: 100 * GB }),
            share({ id: "s2", name: "b", free_bytes: 2048 * GB }),
          ],
        },
      },
    });
    renderApp("/");
    await screen.findByRole("list", { name: "Carpetas compartidas" });
    expect(stats()["libres para subir"]).toBe("Hasta 2 TB");
  });
});
