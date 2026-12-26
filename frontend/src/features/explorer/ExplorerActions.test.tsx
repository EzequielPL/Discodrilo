import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { Entry } from "@/types/api";
import {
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
import { deletePreview } from "./DeleteDialog";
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
      "Esta carpeta también se comparte por separado. Antes, un administrador tiene que quitarla en Ajustes › Carpetas.";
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

  test("deshabilita destinos inválidos y muestra el resumen por elemento", async () => {
    const { calls } = setup(
      moveRoutes({
        body: {
          results: [
            { path: "Documentos", ok: true, new_path: "Fotos/Documentos", error: null },
            {
              path: "informe.pdf",
              ok: false,
              new_path: null,
              error: { code: "CONFLICT", message: "Ya existe un elemento con ese nombre." },
            },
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
    expect(picker).toHaveTextContent("informe.pdf: Ya existe un elemento con ese nombre.");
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
    fireEvent.click(within(picker).getByRole("button", { name: "Crear carpeta" }));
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
  test("lista de nombres: hasta 5 y «y N elementos más»", () => {
    const names = (n: number) => Array.from({ length: n }, (_, i) => `f${i + 1}`);
    expect(deletePreview(names(2))).toEqual({ shown: ["f1", "f2"], more: null });
    expect(deletePreview(names(5))).toEqual({ shown: names(5), more: null });
    // Con uno de más se muestra entero: no compensa «y 1 elemento más».
    expect(deletePreview(names(6))).toEqual({ shown: names(6), more: null });
    expect(deletePreview(names(7))).toEqual({ shown: names(5), more: "y 2 elementos más" });
    expect(deletePreview(names(40)).more).toBe("y 35 elementos más");
    expect(deletePreview(names(3), 1)).toEqual({ shown: ["f1"], more: "y 2 elementos más" });
  });

  test("con muchos elementos el diálogo lista los 5 primeros", async () => {
    const many = Array.from({ length: 9 }, (_, i) => file(`doc-${i + 1}.txt`));
    setup({ "GET /shares/s1/entries": page(many) });
    const first = await row("doc-1.txt");
    fireEvent.click(first);
    fireEvent.keyDown(first, { key: "a", ctrlKey: true });
    fireEvent.click(screen.getByRole("button", { name: "Eliminar" }));
    expect(dialog()).toHaveAccessibleName("Eliminar 9 elementos");
    const names = within(dialog()).getByRole("list", { name: "Elementos que se eliminarán" });
    expect(within(names).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "doc-1.txt",
      "doc-2.txt",
      "doc-3.txt",
      "doc-4.txt",
      "doc-5.txt",
      "y 4 elementos más",
    ]);
  });

  test("confirmación a la papelera; un usuario no ve la opción definitiva", async () => {
    const { calls } = setup({
      "POST /shares/s1/trash": {
        body: {
          results: [
            { path: "Documentos", ok: true, entry_id: "t1", error: null },
            { path: "informe.pdf", ok: true, entry_id: "t2", error: null },
          ],
        },
      },
    });
    fireEvent.click(await row("Documentos"));
    fireEvent.click(await row("informe.pdf"), { ctrlKey: true });
    fireEvent.click(screen.getByRole("button", { name: "Eliminar" }));

    expect(dialog()).toHaveTextContent("Se moverán 2 elementos a la papelera.");
    const names = within(dialog()).getByRole("list", { name: "Elementos que se eliminarán" });
    expect(within(names).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "Documentos",
      "informe.pdf",
    ]);
    expect(dialog()).toHaveTextContent("30 días");
    expect(within(dialog()).queryByRole("checkbox")).not.toBeInTheDocument();
    expect(within(dialog()).queryByText(/definitivamente/)).not.toBeInTheDocument();

    fireEvent.click(within(dialog()).getByRole("button", { name: "Mover a la papelera" }));
    expect(
      await toasts().findByText("Se movieron 2 elementos a la papelera."),
    ).toBeInTheDocument();
    const [trash] = posts(calls, "/shares/s1/trash");
    expect(trash?.body).toEqual({ paths: ["Documentos", "informe.pdf"] });
    expect(trash?.headers["X-CSRF-Token"]).toBe("csrf-luis");
    expect(posts(calls, "/shares/s1/purge")).toHaveLength(0);
  });

  test("la tecla Supr abre el diálogo para la fila con el foco", async () => {
    setup();
    const notas = await row("notas.txt");
    notas.focus();
    fireEvent.keyDown(notas, { key: "Delete" });
    expect(dialog()).toHaveAccessibleName("Eliminar «notas.txt»");
    expect(dialog()).toHaveTextContent("«notas.txt» se moverá a la papelera.");
    fireEvent.click(within(dialog()).getByRole("button", { name: "Cancelar" }));
    expect(notas).toHaveFocus();
  });

  test("admin: la opción definitiva llama a purge y muestra el resumen parcial", async () => {
    const { calls } = setup(
      {
        "POST /shares/s1/purge": {
          body: {
            results: [
              { path: "Fotos", ok: true, entry_id: null, error: null },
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
      { me: adminMe },
    );
    fireEvent.click(await row("Fotos"));
    fireEvent.click(await row("notas.txt"), { ctrlKey: true });
    fireEvent.click(screen.getByRole("button", { name: "Eliminar" }));

    const option = within(dialog()).getByRole("checkbox", {
      name: "Eliminar definitivamente (no se puede deshacer)",
    });
    expect(option).not.toBeChecked();
    fireEvent.click(option);
    expect(dialog()).toHaveTextContent("Se eliminarán definitivamente 2 elementos.");
    fireEvent.click(within(dialog()).getByRole("button", { name: "Eliminar definitivamente" }));

    expect(
      await within(dialog()).findByText("Eliminados definitivamente: 1. Con error: 1."),
    ).toBeInTheDocument();
    expect(dialog()).toHaveTextContent("notas.txt: Sin permiso de escritura.");
    expect(posts(calls, "/shares/s1/purge")[0]?.body).toEqual({ paths: ["Fotos", "notas.txt"] });
    expect(posts(calls, "/shares/s1/trash")).toHaveLength(0);
  });

  test("error de toda la petición (507) se muestra en el diálogo", async () => {
    setup({
      "POST /shares/s1/trash": apiError(507, "INSUFFICIENT_STORAGE", "No queda espacio en disco."),
    });
    fireEvent.click(await row("notas.txt"));
    fireEvent.click(screen.getByRole("button", { name: "Eliminar" }));
    fireEvent.click(within(dialog()).getByRole("button", { name: "Mover a la papelera" }));
    expect(await within(dialog()).findByRole("alert")).toHaveTextContent(
      "No queda espacio en disco.",
    );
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

  test("carpeta vacía: sin borde ni arrastrar, remite a «Subir» y ofrece «Crear carpeta»", async () => {
    setup({ "GET /shares/s1/entries": page([]) });
    expect(await screen.findByText("Esta carpeta está vacía")).toBeInTheDocument();
    const zone = screen.getByTestId("carpeta-vacia");
    expect(zone).not.toHaveClass("border-dashed");
    expect(zone.querySelector("svg[aria-hidden='true']")).not.toBeNull();
    expect(within(zone).getByText("Usa «Subir» para añadir archivos")).toBeInTheDocument();
    expect(within(zone).queryByText(/Suelta archivos/)).not.toBeInTheDocument();
    expect(within(zone).queryByRole("button", { name: /^Subir/ })).not.toBeInTheDocument();
    fireEvent.click(within(zone).getByRole("button", { name: "Crear carpeta" }));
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
    expect(items.map((item) => item.textContent)).toEqual(["Abrir", "Seleccionar"]);
  });

  test("la barra de selección mueve y elimina", async () => {
    setup();
    const notas = await row("notas.txt");
    fireEvent.click(within(notas).getByRole("checkbox"));
    const bar = screen.getByRole("region", { name: "Selección" });
    expect(bar).toHaveTextContent("1 seleccionado");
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
    fireEvent.click(within(bar).getByRole("button", { name: "Eliminar" }));
    expect(dialog()).toHaveAccessibleName("Eliminar «notas.txt»");
    fireEvent.click(within(dialog()).getByRole("button", { name: "Cancelar" }));
    fireEvent.click(within(bar).getByRole("button", { name: "Mover" }));
    expect(dialog()).toHaveAccessibleName("Mover «notas.txt»");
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
    fireEvent.click(screen.getByRole("menuitem", { name: "Nueva carpeta" }));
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
