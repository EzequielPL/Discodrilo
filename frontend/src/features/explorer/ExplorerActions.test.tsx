import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { Entry } from "@/types/api";
import {
  captureDownloads,
  dataRows,
  dir,
  file,
  page,
  row,
  SHARES,
  sizeVirtualizer,
  stubCompactScreen,
  toasts,
} from "../../../tests/explorer";
import { adminMe, apiError, mockApi, renderApp, userMe, type MockReply } from "../../../tests/utils";

sizeVirtualizer();

const ROOT = [dir("Documentos"), dir("Fotos"), file("informe.pdf"), file("notas.txt")];

type Routes = Parameters<typeof mockApi>[0];

function setup(routes: Routes = {}, { route = "/s/s1/", me = userMe } = {}) {
  const mock = mockApi({
    "GET /me": { body: me },
    "GET /shares": { body: SHARES },
    "GET /shares/s1/entries": page(ROOT),
    ...routes,
  });
  const view = renderApp(route);
  return { ...mock, ...view };
}

function dialog() {
  return screen.getByRole("dialog");
}

/** En escritorio, «Nueva carpeta» es un botón de la barra, junto a «Subir» (ADR 0027 §62). */
function openNewFolder() {
  const button = within(screen.getByRole("toolbar", { name: "Acciones" })).getByRole("button", {
    name: "Nueva carpeta",
  });
  button.focus();
  fireEvent.click(button);
  return button;
}

function posts(calls: ReturnType<typeof mockApi>["calls"], path: string) {
  return calls.filter((call) => call.method === "POST" && call.path === path);
}

describe("Explorador › Nueva carpeta", () => {
  test("valida el nombre como el servidor sin llamarlo", async () => {
    const { calls } = setup();
    await dataRows();
    openNewFolder();
    const input = within(dialog()).getByLabelText("Nombre de la carpeta");
    const create = within(dialog()).getByRole("button", { name: "Crear" });

    const cases: [string, string][] = [
      ["   ", "Escribe un nombre."],
      [".oculta", "El nombre no puede empezar por un punto."],
      ["a/b", "El nombre no puede contener «/» ni «\\»."],
      ["a\\b", "El nombre no puede contener «/» ni «\\»."],
      ["ñ".repeat(128), "El nombre es demasiado largo (máximo 255 bytes)."],
    ];
    for (const [value, message] of cases) {
      fireEvent.change(input, { target: { value } });
      fireEvent.click(create);
      expect(input).toHaveAccessibleDescription(message);
      expect(input).toHaveAttribute("aria-invalid", "true");
    }
    expect(posts(calls, "/shares/s1/folders")).toHaveLength(0);
  });

  test("409 muestra «ya existe»; al crear, refresca, selecciona y enfoca la carpeta", async () => {
    let created = false;
    const { calls } = setup({
      "GET /shares/s1/entries": () => page(created ? [...ROOT, dir("Nueva")] : ROOT),
      "POST /shares/s1/folders": [
        apiError(409, "CONFLICT", "Ya existe."),
        (() => {
          created = true;
          return { status: 201, body: dir("Nueva") };
        }) as () => MockReply,
      ],
    });
    await dataRows();
    openNewFolder();
    const input = within(dialog()).getByLabelText("Nombre de la carpeta");
    expect(input).toHaveFocus();

    fireEvent.change(input, { target: { value: "Fotos" } });
    fireEvent.click(within(dialog()).getByRole("button", { name: "Crear" }));
    await waitFor(() =>
      expect(input).toHaveAccessibleDescription("Ya existe un elemento llamado «Fotos» en esta carpeta."),
    );

    fireEvent.change(input, { target: { value: "Nueva" } });
    fireEvent.click(within(dialog()).getByRole("button", { name: "Crear" }));
    expect(await toasts().findByText("Carpeta «Nueva» creada.")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    const folders = posts(calls, "/shares/s1/folders");
    expect(folders.map((call) => call.body)).toEqual([
      { path: "", name: "Fotos" },
      { path: "", name: "Nueva" },
    ]);
    expect(folders[1]?.headers["X-CSRF-Token"]).toBe("csrf-luis");

    const nueva = await row("Nueva");
    await waitFor(() => expect(nueva).toHaveFocus());
    expect(nueva).toHaveAttribute("aria-selected", "true");
  });

  test("Cancelar cierra y devuelve el foco al botón Nueva carpeta", async () => {
    setup({}, { route: "/s/s1/Documentos" });
    await dataRows();
    const opener = openNewFolder();
    fireEvent.click(within(dialog()).getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });
});

describe("Explorador › Renombrar", () => {
  test("F2 abre el diálogo con el nombre sin extensión seleccionado", async () => {
    const { calls } = setup({
      "POST /shares/s1/rename": { body: file("informe 2024.pdf") },
    });
    const informe = await row("informe.pdf");
    fireEvent.click(informe);
    fireEvent.keyDown(informe, { key: "F2" });

    expect(dialog()).toHaveAccessibleName("Renombrar");
    const input = within(dialog()).getByLabelText<HTMLInputElement>("Nuevo nombre");
    expect(input).toHaveValue("informe.pdf");
    expect(input).toHaveFocus();
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, "informe".length]);

    fireEvent.change(input, { target: { value: "informe 2024.pdf" } });
    fireEvent.click(within(dialog()).getByRole("button", { name: "Renombrar" }));
    expect(
      await toasts().findByText("«informe.pdf» se renombró como «informe 2024.pdf»."),
    ).toBeInTheDocument();
    expect(posts(calls, "/shares/s1/rename")[0]?.body).toEqual({
      path: "informe.pdf",
      new_name: "informe 2024.pdf",
    });
  });

  test("avisa si el archivo pierde su extensión, sin impedirlo", async () => {
    const { calls } = setup({ "POST /shares/s1/rename": { body: file("informe") } });
    fireEvent.click(await row("informe.pdf"));
    fireEvent.click(screen.getByRole("button", { name: "Renombrar" }));
    const input = within(dialog()).getByLabelText("Nuevo nombre");
    const notice = within(dialog()).getByRole("status");
    const cases: [string, boolean][] = [
      ["informe 1.5.pdf", false],
      ["informe.PDF", false],
      ["informe.txt", true],
      ["informe 1.5", true],
      // Un nombre que no vale ya tiene su propio error.
      ["", false],
      ["informe", true],
    ];
    for (const [value, lost] of cases) {
      fireEvent.change(input, { target: { value } });
      expect(notice.textContent).toBe(
        lost
          ? "El nombre ya no acaba en «.pdf». El archivo no cambia por dentro, pero puede que no se abra bien."
          : "",
      );
    }
    fireEvent.click(within(dialog()).getByRole("button", { name: "Renombrar" }));
    expect(await toasts().findByText("«informe.pdf» se renombró como «informe».")).toBeInTheDocument();
    expect(posts(calls, "/shares/s1/rename")).toHaveLength(1);
  });

  test.each([dir("Fotos 2024.old"), file("LEEME"), file("Informe 1.5")])(
    "sin extensión que perder no avisa: $name",
    async (entry) => {
      setup({ "GET /shares/s1/entries": page([entry]) });
      fireEvent.click(await row(entry.name));
      fireEvent.click(screen.getByRole("button", { name: "Renombrar" }));
      fireEvent.change(within(dialog()).getByLabelText("Nuevo nombre"), { target: { value: "otro" } });
      expect(within(dialog()).getByRole("status")).toBeEmptyDOMElement();
    },
  );

  test("en una carpeta se selecciona el nombre entero; 409 se muestra en el campo", async () => {
    setup({ "POST /shares/s1/rename": apiError(409, "CONFLICT", "Ya existe.") });
    fireEvent.click(await row("Documentos"));
    fireEvent.click(screen.getByRole("button", { name: "Renombrar" }));
    const input = within(dialog()).getByLabelText<HTMLInputElement>("Nuevo nombre");
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, "Documentos".length]);

    fireEvent.change(input, { target: { value: "Fotos" } });
    fireEvent.click(within(dialog()).getByRole("button", { name: "Renombrar" }));
    await waitFor(() =>
      expect(input).toHaveAccessibleDescription("Ya existe un elemento llamado «Fotos» en esta carpeta."),
    );
    expect(dialog()).toBeInTheDocument();
  });

  test("una carpeta que también se comparte por separado: se ve el motivo, no «Ya existe»", async () => {
    const reason =
      "Esta carpeta también se comparte por separado. Antes, un administrador tiene que quitarla en Ajustes › Discos y carpetas.";
    setup({ "POST /shares/s1/rename": apiError(409, "CONFLICT", reason) });
    fireEvent.click(await row("Documentos"));
    fireEvent.click(screen.getByRole("button", { name: "Renombrar" }));
    const input = within(dialog()).getByLabelText("Nuevo nombre");
    fireEvent.change(input, { target: { value: "Papeles" } });
    fireEvent.click(within(dialog()).getByRole("button", { name: "Renombrar" }));
    expect(await within(dialog()).findByRole("alert")).toHaveTextContent(reason);
    expect(input).not.toHaveAccessibleDescription();
  });
});

describe("Explorador › Mover a…", () => {
  function moveRoutes(reply: MockReply): Routes {
    return {
      "GET /shares/s1/entries": (_init, url) => {
        const path = url.searchParams.get("path");
        if (path === "Fotos") return page([dir("Fotos/2024"), file("Fotos/a.jpg")]);
        if (path === "Fotos/Viaje") return page([]);
        return page(ROOT);
      },
      "POST /shares/s1/move": reply,
    };
  }

  const TAKEN = { code: "CONFLICT", message: "Ya existe un elemento con ese nombre." };
  const ok = (path: string, newPath: string) => ({ path, ok: true, new_path: newPath, error: null });
  const failed = (path: string, error = TAKEN) => ({ path, ok: false, new_path: null, error });

  /** Selecciona `names` y los mueve a «Fotos». */
  async function moveToFotos(...names: string[]) {
    for (const name of names) fireEvent.click(await row(name), { ctrlKey: true });
    fireEvent.click(screen.getByRole("button", { name: "Mover" }));
    const folders = await within(dialog()).findByRole("list", { name: "Carpetas" });
    fireEvent.click(within(folders).getByRole("button", { name: /Fotos/ }));
    fireEvent.click(within(dialog()).getByRole("button", { name: "Mover aquí" }));
  }

  /** `move` y `rename` contestan por turnos con lo que se les da. */
  function replies(...results: object[][]): Routes {
    return {
      ...moveRoutes({}),
      "POST /shares/s1/move": results.map((items) => ({ body: { results: items } })),
    };
  }

  test("un nombre ocupado: ofrece guardar los dos y, al deshacer, vuelve con el suyo", async () => {
    const { calls } = setup({
      ...replies(
        [failed("informe.pdf")],
        [ok("informe.pdf", "Fotos/informe (1).pdf")],
        [ok("Fotos/informe (1).pdf", "informe (1).pdf")],
      ),
      "POST /shares/s1/rename": { body: file("informe.pdf") },
    });
    await moveToFotos("informe.pdf");
    await waitFor(() => expect(dialog()).toHaveAccessibleName("Ya existe «informe.pdf»"));
    expect(dialog()).toHaveTextContent(
      "En «peliculas/Fotos» ya hay un elemento con ese nombre. No se ha reemplazado nada.",
    );
    expect(dialog()).toHaveTextContent(
      "Si guardas los dos, el que mueves se llamará, por ejemplo, «informe (1).pdf».",
    );
    expect(dialog()).not.toHaveTextContent("Movidos");
    expect(within(dialog()).queryByRole("button", { name: "Deshacer" })).not.toBeInTheDocument();
    const both = within(dialog()).getByRole("button", { name: "Guardar los dos" });
    expect(both).toHaveFocus();
    fireEvent.click(both);

    expect(
      await toasts().findByText("«informe.pdf» se movió a «peliculas/Fotos» como «informe (1).pdf»."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.click(toasts().getByRole("button", { name: "Deshacer" }));
    expect(await toasts().findByText("«informe.pdf» volvió a «peliculas».")).toBeInTheDocument();
    expect(posts(calls, "/shares/s1/move").map((call) => call.body)).toEqual([
      { paths: ["informe.pdf"], destination: "Fotos" },
      { paths: ["informe.pdf"], destination: "Fotos", on_conflict: "rename" },
      { paths: ["Fotos/informe (1).pdf"], destination: "", on_conflict: "rename" },
    ]);
    expect(posts(calls, "/shares/s1/rename")[0]?.body).toEqual({
      path: "informe (1).pdf",
      new_name: "informe.pdf",
    });
    await waitFor(async () => expect(await row("informe.pdf")).toHaveFocus());
  });

  test("varios: guarda los dos solo de los que chocan y cuenta el resto", async () => {
    const other = { code: "SHARE_READ_ONLY", message: "Solo lectura." };
    const { calls } = setup(
      replies(
        [failed("Documentos"), failed("informe.pdf"), failed("notas.txt", other)],
        [ok("Documentos", "Fotos/Documentos (1)"), failed("informe.pdf")],
        [ok("Fotos/Documentos (1)", "Documentos (1)")],
      ),
    );
    await moveToFotos("Documentos", "informe.pdf", "notas.txt");
    await waitFor(() => expect(dialog()).toHaveAccessibleName("Ya existen 2 elementos con ese nombre"));
    expect(dialog()).toHaveTextContent("«Documentos (1)»");
    expect(within(dialog()).getByRole("alert")).toHaveTextContent("notas.txt: Solo lectura.");
    fireEvent.click(within(dialog()).getByRole("button", { name: "Guardar los dos" }));

    // Si aun así alguno choca, no lo ofrece otra vez.
    await waitFor(() => expect(dialog()).toHaveAccessibleName("Resultado del movimiento"));
    expect(dialog()).toHaveTextContent("Movidos: 1. Con error: 2.");
    expect(within(dialog()).queryByRole("button", { name: "Guardar los dos" })).not.toBeInTheDocument();
    expect(within(dialog()).getByRole("button", { name: "Cerrar" })).toHaveFocus();
    expect(posts(calls, "/shares/s1/move")[1]?.body).toEqual({
      paths: ["Documentos", "informe.pdf"],
      destination: "Fotos",
      on_conflict: "rename",
    });

    // Sin poder recuperar su nombre (aquí `rename` no contesta), lo dice.
    fireEvent.click(within(dialog()).getByRole("button", { name: "Deshacer" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      await toasts().findByText("«Documentos» volvió a «peliculas», pero se llama «Documentos (1)»."),
    ).toBeInTheDocument();
  });

  test("Deshacer varios: si alguno no vuelve, dice cuántos y por qué", async () => {
    const { calls } = setup(
      replies(
        [ok("informe.pdf", "Fotos/informe.pdf"), ok("notas.txt", "Fotos/notas.txt")],
        [
          ok("Fotos/informe.pdf", "informe.pdf"),
          failed("Fotos/notas.txt", { code: "NOT_FOUND", message: "No existe." }),
        ],
      ),
    );
    await moveToFotos("informe.pdf", "notas.txt");
    expect(
      await toasts().findByText("Se movieron 2 elementos a «peliculas/Fotos»."),
    ).toBeInTheDocument();
    fireEvent.click(toasts().getByRole("button", { name: "Deshacer" }));
    expect(
      await within(screen.getByTestId("toasts-assertive")).findByText(
        "Volvieron 1 de 2 elementos a «peliculas». Del resto: No existe.",
      ),
    ).toBeInTheDocument();
    expect(posts(calls, "/shares/s1/rename")).toHaveLength(0);
  });

  test("deshabilita destinos inválidos y muestra el resumen por elemento", async () => {
    const { calls } = setup(
      moveRoutes({
        body: {
          results: [
            { path: "Documentos", ok: true, new_path: "Fotos/Documentos", error: null },
            failed("informe.pdf", { code: "CONFLICT", message: "Esta carpeta también se comparte." }),
          ],
        },
      }),
    );
    fireEvent.click(await row("Documentos"));
    fireEvent.click(await row("informe.pdf"), { ctrlKey: true });
    fireEvent.click(screen.getByRole("button", { name: "Mover" }));

    const picker = dialog();
    expect(picker).toHaveAccessibleName("Mover 2 elementos");
    const folders = await within(picker).findByRole("list", { name: "Carpetas" });
    // La carpeta movida no es un destino; las demás sí.
    expect(within(folders).getByRole("button", { name: /Documentos/ })).toBeDisabled();
    expect(within(folders).getByRole("button", { name: /Fotos/ })).toBeEnabled();
    // La carpeta actual de los elementos tampoco.
    const submit = within(picker).getByRole("button", { name: "Mover aquí" });
    expect(submit).toBeDisabled();
    expect(submit).toHaveAccessibleDescription("Los elementos ya están en esta carpeta.");

    fireEvent.click(within(folders).getByRole("button", { name: /Fotos/ }));
    expect(await within(picker).findByRole("button", { name: /2024/ })).toBeEnabled();
    const trail = within(picker).getByRole("navigation", { name: "Ruta del destino" });
    expect(within(trail).getAllByRole("button").map((b) => b.textContent)).toEqual([
      "peliculas",
      "Fotos",
    ]);
    expect(within(picker).getByText("«peliculas/Fotos»")).toBeInTheDocument();
    expect(submit).toBeEnabled();
    fireEvent.click(submit);

    expect(await within(picker).findByText("Movidos: 1. Con error: 1.")).toBeInTheDocument();
    expect(picker).toHaveTextContent("No se pudo procesar 1 elemento:");
    expect(picker).toHaveTextContent("informe.pdf: Esta carpeta también se comparte.");
    // Ese 409 no es del nombre: no se arregla guardando los dos.
    expect(within(picker).queryByRole("button", { name: "Guardar los dos" })).not.toBeInTheDocument();
    expect(posts(calls, "/shares/s1/move")[0]?.body).toEqual({
      paths: ["Documentos", "informe.pdf"],
      destination: "Fotos",
    });
    fireEvent.click(within(picker).getByRole("button", { name: "Cerrar" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    // El que se movió sale de la selección; el que falló sigue seleccionado.
    expect(screen.getByText("1 seleccionado")).toBeInTheDocument();
  });

  test("los descendientes de una carpeta movida tampoco son destino", async () => {
    setup({
      "GET /shares/s1/entries": (_init, url) => {
        const path = url.searchParams.get("path");
        if (path === "Documentos") return page([dir("Documentos/Sub")]);
        if (path === "Fotos") return page([dir("Fotos/Sub")]);
        return page(ROOT);
      },
    }, { route: "/s/s1/Fotos" });
    // Se mueve Fotos/Sub desde Fotos: Fotos (actual) y Fotos/Sub quedan bloqueados.
    fireEvent.click(await row("Sub"));
    fireEvent.click(screen.getByRole("button", { name: "Mover" }));
    const picker = dialog();
    const folders = await within(picker).findByRole("list", { name: "Carpetas" });
    fireEvent.click(within(folders).getByRole("button", { name: /Fotos/ }));
    const blocked = await within(picker).findByRole("button", { name: /Sub/ });
    expect(blocked).toBeDisabled();
    expect(blocked).toHaveTextContent("(se está moviendo)");
    expect(within(picker).getByRole("button", { name: "Mover aquí" })).toBeDisabled();
  });

  test("crear carpeta en el selector y mover todo con aviso", async () => {
    const { calls } = setup({
      ...moveRoutes({
        body: {
          results: [{ path: "notas.txt", ok: true, new_path: "Fotos/Viaje/notas.txt", error: null }],
        },
      }),
      "POST /shares/s1/folders": { status: 201, body: dir("Fotos/Viaje") },
    });
    fireEvent.click(await row("notas.txt"));
    fireEvent.click(screen.getByRole("button", { name: "Mover" }));
    const picker = dialog();
    const folders = await within(picker).findByRole("list", { name: "Carpetas" });
    fireEvent.click(within(folders).getByRole("button", { name: /Fotos/ }));
    await within(picker).findByRole("button", { name: /2024/ });

    fireEvent.click(within(picker).getByRole("button", { name: "Nueva carpeta" }));
    fireEvent.change(within(picker).getByLabelText("Nombre de la nueva carpeta"), {
      target: { value: "Viaje" },
    });
    fireEvent.click(within(picker).getByRole("button", { name: "Crear" }));
    expect(await within(picker).findByText("No hay subcarpetas aquí.")).toBeInTheDocument();
    expect(posts(calls, "/shares/s1/folders")[0]?.body).toEqual({ path: "Fotos", name: "Viaje" });

    fireEvent.click(within(picker).getByRole("button", { name: "Mover aquí" }));
    expect(
      await toasts().findByText("«notas.txt» se movió a «peliculas/Fotos/Viaje»."),
    ).toBeInTheDocument();
    expect(posts(calls, "/shares/s1/move")[0]?.body).toEqual({
      paths: ["notas.txt"],
      destination: "Fotos/Viaje",
    });
  });
});

describe("Explorador › Eliminar", () => {
  const ENTRY_IDS: Record<string, string> = {
    Documentos: "t1",
    Fotos: "t2",
    "informe.pdf": "t3",
    "notas.txt": "t4",
  };

  /** Servidor con papelera: el listado deja de tener lo eliminado y lo recupera al restaurar. */
  function withTrash(overrides: Routes = {}, content = ROOT) {
    const trashed = new Set<string>();
    const restores = Object.entries(ENTRY_IDS).map(([path, id]) => [
      `POST /shares/s1/trash/${id}/restore`,
      () => {
        trashed.delete(path);
        return { body: { path, renamed: false } };
      },
    ]);
    const mock = setup({
      "GET /shares/s1/entries": () => page(content.filter(({ path }) => !trashed.has(path))),
      "POST /shares/s1/trash": (init) => {
        const { paths } = JSON.parse(String(init?.body)) as { paths: string[] };
        for (const path of paths) trashed.add(path);
        return {
          body: {
            results: paths.map((path) => ({
              path,
              ok: true,
              entry_id: ENTRY_IDS[path] ?? null,
              error: null,
            })),
          },
        };
      },
      ...Object.fromEntries(restores),
      ...overrides,
    });
    return { ...mock, trashed };
  }

  const gone = (name: string) =>
    waitFor(() => expect(screen.queryByRole("row", { name: new RegExp(name) })).toBeNull());

  test("elimina sin preguntar y «Deshacer» lo devuelve, seleccionado y con el foco", async () => {
    const { calls } = withTrash();
    fireEvent.click(await row("Documentos"));
    fireEvent.click(await row("informe.pdf"), { ctrlKey: true });
    fireEvent.click(screen.getByRole("button", { name: "Eliminar" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    expect(
      await toasts().findByText("Se movieron 2 elementos a la papelera."),
    ).toBeInTheDocument();
    const [trash] = posts(calls, "/shares/s1/trash");
    expect(trash?.body).toEqual({ paths: ["Documentos", "informe.pdf"] });
    expect(trash?.headers["X-CSRF-Token"]).toBe("csrf-luis");
    await gone("Documentos");
    // El siguiente que queda recibe el foco, sin seleccionarse.
    const notas = await row("notas.txt");
    await waitFor(() => expect(notas).toHaveFocus());
    expect(notas).toHaveAttribute("aria-selected", "false");

    fireEvent.click(toasts().getByRole("button", { name: "Deshacer" }));
    expect(await toasts().findByText("Se restauraron 2 elementos.")).toBeInTheDocument();
    const documentos = await row("Documentos");
    await waitFor(() => expect(documentos).toHaveFocus());
    expect(documentos).toHaveAttribute("aria-selected", "true");
    expect(await row("informe.pdf")).toHaveAttribute("aria-selected", "true");
  });

  test("Supr elimina la fila con el foco; mantenida o repetida, no elimina más", async () => {
    const { calls } = withTrash();
    const notas = await row("notas.txt");
    notas.focus();
    fireEvent.keyDown(notas, { key: "Delete" });
    fireEvent.keyDown(notas, { key: "Delete", repeat: true });
    fireEvent.keyDown(notas, { key: "Delete" });
    expect(
      await toasts().findByText("«notas.txt» se movió a la papelera."),
    ).toBeInTheDocument();
    await gone("notas.txt");
    // Era el último: el foco va al anterior.
    const informe = await row("informe.pdf");
    await waitFor(() => expect(informe).toHaveFocus());
    fireEvent.keyDown(informe, { key: "Delete", repeat: true });
    expect(posts(calls, "/shares/s1/trash")).toHaveLength(1);
  });

  test("con el foco en una casilla, Supr elimina lo marcado y nada si no hay nada marcado", async () => {
    const { calls } = withTrash();
    const box = within(await row("notas.txt")).getByRole("checkbox");
    box.focus();
    fireEvent.keyDown(box, { key: "Delete" });
    fireEvent.click(box);
    fireEvent.keyDown(box, { key: "Escape" });
    expect(box).not.toBeChecked();
    fireEvent.click(box);
    fireEvent.keyDown(box, { key: "Delete", repeat: true });
    expect(posts(calls, "/shares/s1/trash")).toHaveLength(0);
    fireEvent.keyDown(box, { key: "Delete" });
    await gone("notas.txt");
    expect(posts(calls, "/shares/s1/trash").map((call) => call.body)).toEqual([
      { paths: ["notas.txt"] },
    ]);
  });

  test("con el foco en una casilla, F2 renombra lo marcado y Ctrl+A marca todo", async () => {
    withTrash();
    const box = within(await row("notas.txt")).getByRole("checkbox");
    box.focus();
    fireEvent.keyDown(box, { key: "a", ctrlKey: true });
    expect(await row("informe.pdf")).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(box, { key: "Escape" });
    fireEvent.click(box);
    fireEvent.keyDown(box, { key: "F2" });
    expect(screen.getByRole("textbox", { name: "Nuevo nombre" })).toHaveValue("notas.txt");
  });

  test("si no queda nada, el foco va al aviso de carpeta vacía", async () => {
    withTrash({}, [file("notas.txt")]);
    const notas = await row("notas.txt");
    notas.focus();
    fireEvent.keyDown(notas, { key: "Delete" });
    const empty = await screen.findByRole("heading", { name: "Esta carpeta está vacía" });
    await waitFor(() => expect(empty).toHaveFocus());
  });

  test("al deshacer dice con qué nombre volvió o por qué no pudo", async () => {
    withTrash({
      "POST /shares/s1/trash/t4/restore": {
        body: { path: "notas (restaurado).txt", renamed: true },
      },
      "POST /shares/s1/trash/t3/restore": apiError(507, "INSUFFICIENT_STORAGE", "No queda espacio."),
    });
    const undo = async (name: string) => {
      const target = await row(name);
      target.focus();
      fireEvent.keyDown(target, { key: "Delete" });
      const message = await toasts().findByText(`«${name}» se movió a la papelera.`);
      fireEvent.click(
        within(message.closest<HTMLElement>(".pointer-events-auto")!).getByRole("button", {
          name: "Deshacer",
        }),
      );
    };
    await undo("notas.txt");
    expect(
      await toasts().findByText(
        "Se restauró «notas.txt» como «notas (restaurado).txt»: ya había otro con ese nombre.",
      ),
    ).toBeInTheDocument();
    await undo("informe.pdf");
    expect(
      await toasts("assertive").findByText(
        "No se pudo restaurar «informe.pdf»: No queda espacio.",
      ),
    ).toBeInTheDocument();
  });

  test("si algo no se pudo eliminar, un diálogo dice qué y por qué, y deja deshacer el resto", async () => {
    const { calls } = withTrash(
      {
        "POST /shares/s1/trash": {
          body: {
            results: [
              { path: "Fotos", ok: true, entry_id: "t2", error: null },
              {
                path: "notas.txt",
                ok: false,
                entry_id: null,
                error: { code: "FORBIDDEN", message: "Sin permiso de escritura." },
              },
            ],
          },
        },
      },
    );
    fireEvent.click(await row("Fotos"));
    fireEvent.click(await row("notas.txt"), { ctrlKey: true });
    fireEvent.click(screen.getByRole("button", { name: "Eliminar" }));
    const result = await screen.findByRole("dialog", { name: "Resultado de la eliminación" });
    expect(result).toHaveTextContent("Enviados a la papelera: 1. Con error: 1.");
    expect(result).toHaveTextContent("notas.txt: Sin permiso de escritura.");
    fireEvent.click(within(result).getByRole("button", { name: "Deshacer" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(await toasts().findByText("Se restauró «Fotos».")).toBeInTheDocument();
    expect(posts(calls, "/shares/s1/trash/t2/restore")).toHaveLength(1);
  });

  test("si falla toda la petición (507), se avisa y no cambia nada", async () => {
    withTrash({
      "POST /shares/s1/trash": apiError(507, "INSUFFICIENT_STORAGE", "No queda espacio en disco."),
    });
    const notas = await row("notas.txt");
    fireEvent.click(notas);
    fireEvent.click(screen.getByRole("button", { name: "Eliminar" }));
    expect(
      await toasts("assertive").findByText("No queda espacio en disco."),
    ).toBeInTheDocument();
    expect(notas).toHaveAttribute("aria-selected", "true");
  });

  test("tampoco un administrador puede eliminar definitivamente desde aquí", async () => {
    const { calls } = withTrash({ "GET /me": { body: adminMe } });
    fireEvent.click(await row("notas.txt"));
    fireEvent.click(screen.getByRole("button", { name: "Eliminar" }));
    await gone("notas.txt");
    expect(posts(calls, "/shares/s1/purge")).toHaveLength(0);
  });
});

describe("Explorador › permisos y límites", () => {
  test("con permiso ver no hay acciones de edición ni atajos", async () => {
    setup({ "GET /shares/s2/entries": page([file("a.pdf")]) }, { route: "/s/s2/" });
    const a = await row("a.pdf");
    for (const name of ["Nueva carpeta", "Renombrar", "Mover", "Eliminar", "Subir"]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
    expect(screen.getByText(/montada en solo lectura/)).toBeInTheDocument();
    fireEvent.click(a);
    fireEvent.keyDown(a, { key: "F2" });
    fireEvent.keyDown(a, { key: "Delete" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  test("más de 1000 elementos: se bloquean eliminar, mover y descargar con aviso", async () => {
    const many: Entry[] = Array.from({ length: 1001 }, (_, i) =>
      file(`f${String(i).padStart(4, "0")}.txt`),
    );
    const { calls } = setup({ "GET /shares/s1/entries": page(many) });
    await dataRows();
    fireEvent.click(screen.getByRole("checkbox", { name: "Seleccionar todos los archivos" }));
    expect(screen.getByText("1001 seleccionados")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Eliminar" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const errors = toasts("assertive");
    expect(errors.getByText(/No se pueden procesar más de 1000 elementos a la vez/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Mover" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Descargar" }));
    expect(errors.getAllByText(/No se pueden procesar más de 1000/)).toHaveLength(3);
    expect(calls.some((call) => call.method === "POST")).toBe(false);
  });
});

describe("Explorador › móvil", () => {
  stubCompactScreen();

  test("carpeta vacía: sin borde ni arrastrar, remite a «Subir» y ofrece «Nueva carpeta»", async () => {
    setup({ "GET /shares/s1/entries": page([]) });
    expect(await screen.findByText("Esta carpeta está vacía")).toBeInTheDocument();
    const zone = screen.getByTestId("carpeta-vacia");
    expect(zone).not.toHaveClass("border-dashed");
    expect(zone.querySelector("svg[aria-hidden='true']")).not.toBeNull();
    expect(within(zone).getByText("Usa «Subir» para añadir archivos")).toBeInTheDocument();
    expect(within(zone).queryByText(/Suelta archivos/)).not.toBeInTheDocument();
    expect(within(zone).queryByRole("button", { name: /^Subir/ })).not.toBeInTheDocument();
    fireEvent.click(within(zone).getByRole("button", { name: "Nueva carpeta" }));
    expect(screen.getByRole("dialog", { name: "Nueva carpeta" })).toBeInTheDocument();
  });

  test("menú ⋯ por elemento con las acciones; Escape devuelve el foco", async () => {
    setup();
    const informe = await row("informe.pdf");
    const more = within(informe).getByRole("button", { name: "Acciones de informe.pdf" });
    fireEvent.click(more);

    const menu = screen.getByRole("menu", { name: "informe.pdf" });
    const items = within(menu).getAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "Abrir",
      "Descargar",
      "Seleccionar",
      "Renombrar",
      "Mover a…",
      "Eliminar",
    ]);
    expect(items[0]).toHaveFocus();
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(items[1]).toHaveFocus();
    fireEvent.keyDown(menu, { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(more).toHaveFocus();
    // Abrir el menú no selecciona la fila.
    expect(informe).toHaveAttribute("aria-selected", "false");

    fireEvent.click(more);
    fireEvent.click(screen.getByRole("menuitem", { name: "Renombrar" }));
    expect(dialog()).toHaveAccessibleName("Renombrar");
    fireEvent.click(within(dialog()).getByRole("button", { name: "Cancelar" }));
    expect(more).toHaveFocus();
  });

  test("con permiso ver el menú solo ofrece abrir, descargar y seleccionar", async () => {
    setup({ "GET /shares/s2/entries": page([dir("Carpeta")]) }, { route: "/s/s2/" });
    const carpeta = await row("Carpeta");
    fireEvent.click(within(carpeta).getByRole("button", { name: "Acciones de Carpeta" }));
    const items = within(screen.getByRole("menu")).getAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual(["Abrir", "Descargar", "Seleccionar"]);
  });

  test("«Descargar» de una carpeta en el menú ⋯ la prepara en ZIP (ADR 0027 §129)", async () => {
    const downloads = captureDownloads();
    const { calls } = setup({
      "POST /shares/s1/archive": {
        status: 201,
        body: { archive_id: "a1", expires_at: "2026-12-06T10:05:00Z", name: "Fotos.zip" },
      },
    });
    const fotos = await row("Fotos");
    fireEvent.click(within(fotos).getByRole("button", { name: "Acciones de Fotos" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Descargar" }));
    await waitFor(() => expect(downloads).toEqual(["/api/v1/shares/s1/archive/a1"]));
    expect(posts(calls, "/shares/s1/archive")[0]?.body).toEqual({ paths: ["Fotos"] });
    expect(fotos).toHaveAttribute("aria-selected", "false");
  });

  test("la barra de selección mueve y elimina", async () => {
    setup({
      "POST /shares/s1/trash": {
        body: { results: [{ path: "notas.txt", ok: true, entry_id: "t4", error: null }] },
      },
    });
    const notas = await row("notas.txt");
    expect(screen.getByRole("button", { name: "Descargar todo" })).toBeEnabled();
    fireEvent.click(within(notas).getByRole("checkbox"));
    const bar = screen.getByRole("region", { name: "Selección" });
    expect(bar).toHaveTextContent("1 seleccionado");
    // Solo queda el «Descargar» de la selección (ADR 0027 §143).
    expect(screen.queryByRole("button", { name: "Descargar todo" })).not.toBeInTheDocument();
    // Una sola fila: icono sobre etiqueta corta, con áreas de 44 px o más.
    const buttons = within(bar).getAllByRole("button");
    expect(buttons.map((button) => button.textContent)).toEqual([
      "",
      "Descargar",
      "Renombrar",
      "Mover",
      "Eliminar",
    ]);
    expect(buttons[0]).toHaveAccessibleName("Quitar selección");
    for (const button of buttons.slice(1)) expect(button).toHaveClass("min-h-12", "min-w-11");
    // En móvil no hay acciones de selección en la barra superior.
    expect(screen.queryByRole("group", { name: "Selección" })).not.toBeInTheDocument();
    expect(within(bar).getByRole("button", { name: "Renombrar" })).toBeEnabled();
    fireEvent.click(within(bar).getByRole("button", { name: "Mover" }));
    expect(dialog()).toHaveAccessibleName("Mover «notas.txt»");
    fireEvent.click(within(dialog()).getByRole("button", { name: "Cancelar" }));
    fireEvent.click(within(bar).getByRole("button", { name: "Eliminar" }));
    expect(
      await toasts().findByText("«notas.txt» se movió a la papelera."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Selección" })).not.toBeInTheDocument();
  });

  test("al crear una carpeta no se selecciona: se enfoca y se resalta un momento", async () => {
    let created = false;
    setup({
      "GET /shares/s1/entries": () => page(created ? [...ROOT, dir("Nueva")] : ROOT),
      "POST /shares/s1/folders": (() => {
        created = true;
        return { status: 201, body: dir("Nueva") };
      }) as () => MockReply,
    });
    await dataRows();
    fireEvent.click(screen.getByRole("button", { name: "Subir" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Crear carpeta" }));
    fireEvent.change(within(dialog()).getByLabelText("Nombre de la carpeta"), {
      target: { value: "Nueva" },
    });
    fireEvent.click(within(dialog()).getByRole("button", { name: "Crear" }));
    expect(await toasts().findByText("Carpeta «Nueva» creada.")).toBeInTheDocument();
    // En móvil el aviso sale arriba: no tapa la barra de selección ni el botón flotante.
    expect(screen.getByTestId("toasts-polite").parentElement).toHaveClass("top-20");

    const nueva = await row("Nueva");
    await waitFor(() => expect(nueva).toHaveFocus());
    expect(nueva).toHaveAttribute("aria-selected", "false");
    expect(nueva).toHaveAttribute("data-highlighted", "true");
    expect(screen.queryByRole("region", { name: "Selección" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Subir" })).toBeInTheDocument();
    await waitFor(() => expect(nueva).not.toHaveAttribute("data-highlighted"), { timeout: 3000 });
  });
});
