import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { API, apiAs, explorerUrl, isMobile, openSearch, row, shareId, testFolder, useView } from "../support/api";
import { authFile, SHARES, type Role } from "../support/entorno";

const EDIT_ACTIONS = ["Nueva carpeta", "Renombrar", "Mover", "Eliminar"];

async function openDocs(page: Page) {
  await page.goto(explorerUrl(await shareId()));
  await expect(page.getByRole("heading", { name: SHARES.documentos, level: 1 })).toBeVisible();
  await expect(row(page, "notas.txt")).toBeVisible();
}

test.describe("abrir carpetas", () => {
  test.use({ storageState: authFile("editora") });

  // En una ventana estrecha, y en las dos vistas, el segundo clic no cae en otra carpeta.
  for (const view of ["cuadricula", "lista"] as const) {
    test(`doble clic abre la carpeta pulsada: la barra no cambia de alto al seleccionar (${view})`, async ({
      page,
    }, info) => {
      test.skip(isMobile(info), "Solo escritorio: en móvil se abre con un toque.");
      await useView(page, view);
      const folder = testFolder(info, `doble-clic-${view}`);
      for (const name of ["uno", "dos", "tres", "cuatro"]) mkdirSync(join(folder.dir, name), { recursive: true });
      const url = explorerUrl(await shareId(), folder.path);
      const toolbar = page.getByRole("toolbar", { name: "Acciones" });
      for (const width of [768, 1024, 1220, 1280, 1366, 1440]) {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(url);
        const target = row(page, "tres");
        await expect(target).toBeVisible();
        const height = (await toolbar.boundingBox())!.height;

        // Dos clics con el ratón en el mismo punto, dejando que la barra se pinte entre
        // ellos: `dblclick()` podría terminar antes de que React la actualizara.
        const box = (await target.boundingBox())!;
        await page.mouse.move(box.x + 120, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.up();
        await expect(toolbar.getByRole("group", { name: "Selección" })).toBeVisible();
        expect((await toolbar.boundingBox())!.height, `alto a ${width} px`).toBe(height);
        expect(
          await toolbar.evaluate((element) => element.scrollWidth - element.clientWidth),
          `desborde a ${width} px`,
        ).toBeLessThanOrEqual(0);
        await page.mouse.down({ clickCount: 2 });
        await page.mouse.up({ clickCount: 2 });
        await expect(page.getByRole("heading", { level: 1 }), `a ${width} px`).toHaveText("tres");
      }
    });
  }

  test("un clic en el nombre abre; el segundo de un doble clic no toca lo que aparece (ADR 0027 §142)", async ({
    page,
  }, info) => {
    test.skip(isMobile(info), "Solo escritorio: en móvil se abre con un toque.");
    const folder = testFolder(info, "nombre", { "informe.txt": "1\n" });
    // Dentro, en el mismo sitio, hay otra carpeta con el mismo nombre.
    mkdirSync(join(folder.dir, "uno", "uno", "uno"), { recursive: true });
    const url = explorerUrl(await shareId(), folder.path);
    const title = page.getByRole("heading", { level: 1 });
    const cursor = (target: Locator) => target.evaluate((element) => getComputedStyle(element).cursor);
    for (const view of ["Cuadrícula", "Lista"]) {
      await page.goto(url);
      await page.getByRole("radiogroup", { name: "Vista" }).getByTitle(view).click();
      const target = row(page, "uno");
      const name = target.getByText("uno", { exact: true });
      expect(await cursor(name)).toBe("pointer");
      expect(await cursor(target)).toBe("default");

      // Con una pausa entre los dos clics, para que lo de dentro ya esté pintado.
      const box = (await name.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.up();
      await expect(title).toHaveText("uno");
      await expect(row(page, "uno")).toBeVisible();
      await page.mouse.down({ clickCount: 2 });
      await page.mouse.up({ clickCount: 2 });
      await expect(page).toHaveURL(new RegExp(`${folder.name}/uno$`));
      await expect(row(page, "uno")).toHaveAttribute("aria-selected", "false");
      await page.goBack();
      await expect(title).toHaveText(folder.name);
    }

    // Un archivo se abre en el visor sin seleccionarlo; con Ctrl se selecciona.
    const file = row(page, "informe.txt").getByText("informe.txt", { exact: true });
    await file.click({ modifiers: ["ControlOrMeta"] });
    await expect(row(page, "informe.txt")).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Escape");
    await file.click();
    await expect(page).toHaveURL(/\?ver=informe\.txt$/);
    await page.getByRole("button", { name: "Cerrar visor" }).click();
    await expect(row(page, "informe.txt")).toHaveAttribute("aria-selected", "false");
  });

  test("una carpeta con punto se abre, se recarga y admite enlace directo", async ({ page }, info) => {
    const folder = testFolder(info, "con-punto");
    const dir = join(folder.dir, "Dr. House");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "episodio.txt"), "1\n");
    const id = await shareId();
    await page.goto(explorerUrl(id, folder.path));
    if (isMobile(info)) await row(page, "Dr. House").click();
    else await row(page, "Dr. House").dblclick();
    await expect(row(page, "episodio.txt")).toBeVisible();
    await page.reload();
    await expect(row(page, "episodio.txt")).toBeVisible();
    const response = await page.goto(explorerUrl(id, `${folder.path}/Dr. House`));
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Dr. House");
  });
});

for (const role of ["admin", "editora"] as const satisfies Role[]) {
  test.describe(`explorador como ${role}`, () => {
    test.use({ storageState: authFile(role) });

    test("ve las acciones de edición", async ({ page }, info) => {
      await openDocs(page);
      await expect(page.getByTitle("Permiso: Editar", { exact: true })).toBeVisible();
      if (isMobile(info)) {
        // Móvil: botón flotante de subida y menú por elemento con todas las acciones.
        await expect(page.getByRole("button", { name: "Subir" })).toBeVisible();
        await page.getByRole("button", { name: "Acciones de notas.txt" }).click();
        const menu = page.getByRole("menu");
        for (const name of ["Abrir", "Descargar", "Renombrar", "Mover a…", "Eliminar"]) {
          await expect(menu.getByRole("menuitem", { name })).toBeVisible();
        }
        await page.keyboard.press("Escape");
        await expect(menu).toBeHidden();
      } else {
        // «Subir» (único primario) con Archivos y Carpeta; «Nueva carpeta» es un
        // botón secundario aparte, en la misma línea (ADR 0027 §62).
        const toolbar = page.getByRole("toolbar", { name: "Acciones" });
        const upload = toolbar.getByRole("button", { name: "Subir" });
        await expect(upload).toBeEnabled();
        await upload.click();
        await expect(page.getByRole("menu", { name: "Subir" }).getByRole("menuitem")).toHaveText([
          "Archivos",
          "Carpeta",
        ]);
        await page.keyboard.press("Escape");
        const newFolder = toolbar.getByRole("button", { name: "Nueva carpeta" });
        const download = toolbar.getByRole("button", { name: "Descargar carpeta" });
        const tops = await Promise.all(
          [upload, newFolder, download].map(async (button) => (await button.boundingBox())!.y),
        );
        expect(new Set(tops.map(Math.round)).size).toBe(1);
        await newFolder.click();
        await expect(page.getByRole("dialog", { name: "Nueva carpeta" })).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(newFolder).toBeFocused();
        // Las acciones de selección solo aparecen con algo seleccionado.
        for (const name of ["Descargar", "Renombrar", "Mover", "Eliminar"]) {
          await expect(toolbar.getByRole("button", { name, exact: true })).toHaveCount(0);
        }
        await row(page, "notas.txt").click();
        const selection = toolbar.getByRole("group", { name: "Selección" });
        await expect(selection.getByText("1 seleccionado")).toBeVisible();
        for (const name of ["Descargar", "Renombrar", "Mover", "Eliminar"]) {
          await expect(selection.getByRole("button", { name, exact: true })).toBeEnabled();
        }
        // Con selección se ocultan las dos de la carpeta: dejan sitio a la barra
        // contextual y solo queda un «Descargar» (ADR 0027 §149).
        await expect(newFolder).toHaveCount(0);
        await expect(download).toHaveCount(0);
      }
    });

    test("menú contextual: clic derecho, teclado y dentro de la ventana", async ({ page }, info) => {
      test.skip(isMobile(info), "Solo escritorio: en móvil está el menú ⋯ (ADR 0027 §80).");
      await openDocs(page);
      const notas = row(page, "notas.txt");
      await notas.click({ button: "right" });
      const menu = page.getByRole("menu", { name: "Acciones de notas.txt" });
      await expect(menu).toBeVisible();
      await expect(notas).toHaveAttribute("aria-selected", "true");
      for (const name of ["Abrir", "Descargar", "Renombrar", "Mover a…", "Eliminar"]) {
        await expect(menu.getByRole("menuitem", { name, exact: true })).toBeVisible();
      }
      await expect(menu.getByRole("menuitem", { name: "Abrir" })).toBeFocused();

      // Renombrar desde el menú; al cancelar, el foco vuelve a la fila.
      await menu.getByRole("menuitem", { name: "Renombrar" }).click();
      const dialog = page.getByRole("dialog", { name: "Renombrar" });
      await expect(dialog).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(notas).toBeFocused();

      // Mayús+F10 desde el teclado; Escape lo cierra y devuelve el foco.
      await page.keyboard.press("Shift+F10");
      await expect(menu).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(menu).toBeHidden();
      await expect(notas).toBeFocused();

      // Junto al borde derecho e inferior se abre hacia dentro de la ventana.
      const viewport = page.viewportSize()!;
      const box = (await notas.boundingBox())!;
      await notas.click({
        button: "right",
        position: { x: box.width - 4, y: box.height / 2 },
      });
      const menuBox = (await menu.boundingBox())!;
      expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(viewport.width);
      expect(menuBox.y + menuBox.height).toBeLessThanOrEqual(viewport.height);
      // Un clic fuera lo cierra.
      await page.getByRole("heading", { level: 1 }).click();
      await expect(menu).toBeHidden();
    });

    test("menú contextual en la cabecera, sobre la carpeta o la selección (§94)", async ({
      page,
    }, info) => {
      test.skip(isMobile(info), "En móvil no hay cabecera de columnas.");
      const folder = testFolder(info, `cabecera-${role}`, { "a.txt": "a", "b.txt": "b" });
      await page.goto(explorerUrl(await shareId(), folder.path));
      await expect(row(page, "a.txt")).toBeVisible();
      const header = page.getByRole("columnheader", { name: "Tipo" });
      const ofFolder = page.getByRole("menu", { name: `Acciones de la carpeta ${folder.name}` });
      await header.click({ button: "right" });
      await expect(ofFolder.getByRole("menuitem")).toHaveCount(3);
      await ofFolder.getByRole("menuitem", { name: "Seleccionar todo" }).click();
      await expect(row(page, "a.txt")).toBeFocused();

      // Con todo seleccionado, el mismo sitio ofrece las acciones de la selección.
      await header.click({ button: "right" });
      const ofSelection = page.getByRole("menu", { name: "Acciones de 2 elementos" });
      await expect(ofSelection.getByRole("menuitem", { name: "Eliminar" })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(ofSelection).toBeHidden();

      // Desde el teclado, en un botón de la cabecera; Escape devuelve el foco a él.
      const sort = page.getByRole("button", { name: "Nombre", exact: true });
      await sort.focus();
      await page.keyboard.press("Shift+F10");
      await expect(ofSelection).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(sort).toBeFocused();

      // En la miga de la carpeta: Nueva carpeta la crea dentro y sale en el listado.
      const crumb = page
        .getByRole("navigation", { name: "Ruta" })
        .getByRole("link", { name: folder.name });
      await crumb.click({ button: "right" });
      await ofFolder.getByRole("menuitem", { name: "Nueva carpeta" }).click();
      const dialog = page.getByRole("dialog", { name: `Nueva carpeta en «${folder.name}»` });
      await dialog.getByLabel("Nombre de la carpeta").fill("Desde el menú");
      await page.keyboard.press("Enter");
      await expect(row(page, "Desde el menú")).toBeVisible();

      // En Inicio, el mismo diálogo para la carpeta compartida; se cancela.
      await page.goto("/");
      const card = page
        .getByRole("list", { name: "Carpetas compartidas" })
        .getByRole("link", { name: SHARES.documentos });
      await card.click({ button: "right" });
      await page.getByRole("menuitem", { name: "Nueva carpeta" }).click();
      await expect(
        page.getByRole("dialog", { name: `Nueva carpeta en «${SHARES.documentos}»` }),
      ).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(card).toBeFocused();
    });
  });
}

test.describe("explorador como lector (`ver`)", () => {
  test.use({ storageState: authFile("lector") });

  test("menú contextual de las carpetas en Inicio, menú lateral y migas; el del navegador, no (§94)", async ({
    page,
  }, info) => {
    test.skip(isMobile(info), "Solo escritorio.");
    // Se apunta si algún clic derecho dejó pasar el menú del navegador.
    await page.addInitScript(() => {
      window.addEventListener("contextmenu", (event) =>
        setTimeout(() => (document.documentElement.dataset.nativo = String(!event.defaultPrevented))),
      );
    });
    const native = () => page.locator("html").getAttribute("data-nativo");
    await page.goto("/");
    const card = page
      .getByRole("list", { name: "Carpetas compartidas" })
      .getByRole("link", { name: SHARES.documentos });
    const menu = page.getByRole("menu", { name: `Acciones de la carpeta ${SHARES.documentos}` });
    await card.click({ button: "right" });
    await expect(menu.getByRole("menuitem")).toHaveText(["Abrir", "Descargar carpeta"]);
    await page.keyboard.press("Escape");
    await expect(card).toBeFocused();
    await page.keyboard.press("Shift+F10");
    await expect(menu).toBeVisible();
    await page.keyboard.press("Escape");

    // Fuera de las carpetas no sale ningún menú; en un campo de texto, el del navegador.
    await page.getByRole("heading", { level: 1 }).click({ button: "right" });
    await expect.poll(native).toBe("false");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await page.goto("/cuenta");
    await page.locator('input[type="password"]').first().click({ button: "right" });
    await expect.poll(native).toBe("true");

    const nav = page.getByRole("navigation", { name: "Principal" });
    await nav.getByRole("link", { name: SHARES.documentos }).click({ button: "right" });
    await menu.getByRole("menuitem", { name: "Abrir" }).click();
    await expect(page.getByRole("heading", { name: SHARES.documentos, level: 1 })).toBeVisible();

    const crumb = page.getByRole("navigation", { name: "Ruta" }).getByRole("link", { name: SHARES.documentos });
    await crumb.click({ button: "right" });
    const download = page.waitForEvent("download");
    await menu.getByRole("menuitem", { name: "Descargar carpeta" }).click();
    expect((await download).suggestedFilename()).toMatch(/\.zip$/);
  });

  test("solo ve, busca y descarga: sin acciones de edición", async ({ page }, info) => {
    await openDocs(page);
    await expect(page.getByTitle(/^Permiso: Ver/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Subir" })).toHaveCount(0);
    for (const name of EDIT_ACTIONS) {
      await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
    }
    const download = isMobile(info) ? "Descargar todo" : "Descargar carpeta";
    await expect(page.getByRole("button", { name: download })).toBeVisible();
    if (isMobile(info)) {
      await page.getByRole("button", { name: "Acciones de notas.txt" }).click();
      const menu = page.getByRole("menu");
      await expect(menu.getByRole("menuitem")).toHaveText(["Abrir", "Descargar", "Seleccionar"]);
      await page.keyboard.press("Escape");
    } else {
      // El menú contextual tampoco ofrece acciones de edición.
      await row(page, "notas.txt").click({ button: "right" });
      const menu = page.getByRole("menu", { name: "Acciones de notas.txt" });
      await expect(menu.getByRole("menuitem")).toHaveCount(2);
      await expect(menu.getByRole("menuitem", { name: "Abrir" })).toBeVisible();
      await expect(menu.getByRole("menuitem", { name: "Descargar" })).toBeVisible();
      await page.keyboard.press("Escape");
    }

    // Búsqueda: resultados con la carpeta que los contiene (ADR 0027 §39).
    const box = await openSearch(page);
    await expect(box).toHaveAttribute("placeholder", `Buscar en ${SHARES.documentos}…`);
    await box.fill("notas");
    const results = page.getByRole("list", { name: "Resultados" });
    // Nombre accesible: nombre, «en» y carpeta (la raíz es el propio share).
    await expect(results.getByRole("button", { name: /^d-notas\.txt en Documentos\/Visor/ })).toBeVisible();
    // Visible: la carpeta («en» solo para lectores de pantalla).
    await expect(results.getByText(/^en Documentos\/Visor$/)).toBeVisible();
    await expect(results.getByRole("button", { name: /^notas\.txt en Documentos(?!\/)/ })).toBeVisible();
    await box.fill("no-existe-nada");
    await expect(
      page.getByRole("heading", { name: `No hay resultados para «no-existe-nada» en ${SHARES.documentos}` }),
    ).toBeVisible();
    // La primera vez Escape borra lo escrito; la segunda, cierra.
    await page.keyboard.press("Escape");
    await expect(box).toHaveValue("");
    await page.keyboard.press("Escape");
    await expect(box).toHaveCount(0);

    // Sin otras carpetas: el menú lateral solo ofrece Documentos y no hay Usuarios.
    // En móvil la franja no lista carpetas (ADR 0027 §64).
    const nav = page.getByRole("navigation", { name: "Principal" });
    if (isMobile(info)) {
      await expect(nav.getByRole("list", { name: "Carpetas" })).toHaveCount(0);
    } else {
      await expect(nav.getByRole("list", { name: "Carpetas" }).getByRole("link")).toHaveText([
        SHARES.documentos,
      ]);
    }
    await expect(nav.getByRole("link", { name: "Usuarios" })).toHaveCount(0);
  });

  test("tampoco puede modificar por la API", async () => {
    const { api, csrf } = await apiAs("lector");
    const id = await shareId();
    const headers = { "X-CSRF-Token": csrf };
    const create = await api.post(`${API}/shares/${id}/folders`, {
      headers,
      data: { path: "", name: "intruso" },
    });
    expect(create.status()).toBe(403);
    const rename = await api.post(`${API}/shares/${id}/rename`, {
      headers,
      data: { path: "notas.txt", new_name: "cambiado.txt" },
    });
    expect(rename.status()).toBe(403);
    // Ni ve los shares sin permiso.
    const other = await api.get(`${API}/shares/${await shareId(SHARES.fotos)}/entries`);
    expect(other.status()).toBe(403);
    await api.dispose();
  });
});

test.describe("enlaces simbólicos", () => {
  test.use({ storageState: authFile("admin") });
  // En Windows crear symlinks exige privilegios: este caso corre en la CI (Linux).
  test.skip(process.platform === "win32", "Depende de symlinks: solo Linux (CI)");

  test("un symlink que sale del share aparece deshabilitado", async ({ page }) => {
    await page.goto(explorerUrl(await shareId(), "Enlaces"));
    const link = row(page, "fuera");
    await expect(link).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByText("Enlace no disponible").first()).toBeAttached();
  });
});

test.describe("tipografía", () => {
  test.use({ storageState: authFile("admin") });

  test("Geist se sirve localmente como font/woff2", async ({ page }) => {
    const fonts: { url: string; type: string | undefined }[] = [];
    page.on("response", (response) => {
      if (response.url().endsWith(".woff2")) {
        fonts.push({ url: response.url(), type: response.headers()["content-type"] });
      }
    });
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Inicio", level: 1 })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.fonts.check('16px "Geist Variable"'))).toBe(true);
    expect(fonts.length).toBeGreaterThan(0);
    for (const font of fonts) {
      expect(new URL(font.url).origin).toBe(new URL(page.url()).origin);
      expect(font.type).toBe("font/woff2");
    }
  });
});
