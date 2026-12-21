import { expect, test, type Page } from "@playwright/test";
import { API, apiAs, explorerUrl, isMobile, row, shareId } from "../support/api";
import { authFile, SHARES, type Role } from "../support/entorno";

const EDIT_ACTIONS = ["Nueva carpeta", "Renombrar", "Mover", "Eliminar"];

async function openDocs(page: Page) {
  await page.goto(explorerUrl(await shareId()));
  await expect(page.getByRole("heading", { name: SHARES.documentos, level: 1 })).toBeVisible();
  await expect(row(page, "notas.txt")).toBeVisible();
}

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
        // Con selección, «Nueva carpeta» se oculta para dejar sitio a la barra
        // contextual; «Descargar carpeta» se queda, como antes.
        await expect(newFolder).toHaveCount(0);
        await expect(download).toBeVisible();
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
  });
}

test.describe("explorador como lector (`ver`)", () => {
  test.use({ storageState: authFile("lector") });

  test("solo ve, busca y descarga: sin acciones de edición", async ({ page }, info) => {
    await openDocs(page);
    await expect(page.getByTitle(/^Permiso: Ver/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Subir" })).toHaveCount(0);
    for (const name of EDIT_ACTIONS) {
      await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
    }
    await expect(page.getByRole("button", { name: "Descargar carpeta" })).toBeVisible();
    if (isMobile(info)) {
      await page.getByRole("button", { name: "Acciones de notas.txt" }).click();
      const menu = page.getByRole("menu");
      await expect(menu.getByRole("menuitem")).toHaveText(["Abrir", "Descargar"]);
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
    const box = page.getByRole("searchbox", { name: /Buscar en/ });
    await expect(box).toHaveAttribute("placeholder", `Buscar en ${SHARES.documentos}…`);
    await box.fill("notas");
    const results = page.getByRole("list", { name: "Resultados" });
    // Nombre accesible: nombre, «en» y carpeta (la raíz es el propio share).
    await expect(results.getByRole("button", { name: /^d-notas\.txt en Documentos\/Visor/ })).toBeVisible();
    // Visible: la carpeta («en» solo para lectores de pantalla).
    await expect(results.getByText(/^en Documentos\/Visor$/)).toBeVisible();
    await expect(results.getByRole("button", { name: /^notas\.txt en Documentos(?!\/)/ })).toBeVisible();
    await page.getByRole("searchbox", { name: /Buscar en/ }).fill("no-existe-nada");
    await expect(
      page.getByRole("heading", { name: `No hay resultados para «no-existe-nada» en ${SHARES.documentos}` }),
    ).toBeVisible();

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
    await expect(page.getByRole("heading", { name: "Carpetas compartidas", level: 1 })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.fonts.check('16px "Geist Variable"'))).toBe(true);
    expect(fonts.length).toBeGreaterThan(0);
    for (const font of fonts) {
      expect(new URL(font.url).origin).toBe(new URL(page.url()).origin);
      expect(font.type).toBe("font/woff2");
    }
  });
});
