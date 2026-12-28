import { expect, test } from "@playwright/test";
import {
  explorerUrl,
  isMobile,
  openSearch,
  row,
  searchButton,
  shareId,
  testFolder,
} from "../support/api";
import { expectNoSeriousViolations } from "../support/axe";
import { SHARES, authFile } from "../support/entorno";

// Buscador flotante con historial (ADR 0027 §93). Lo que solo se comprueba con un
// navegador real: el atajo, el foco del <dialog>, el sitio que ocupa y axe.
test.use({ storageState: authFile("admin") });

test("Ctrl+F: barra flotante, resultados con el teclado e historial tras recargar", async ({
  page,
}, info) => {
  test.skip(isMobile(info), "atajo de teclado");
  await page.goto(explorerUrl(await shareId()));
  await expect(row(page, "notas.txt")).toBeVisible();
  const grid = page.getByRole("grid", { name: `Archivos de ${SHARES.documentos}` });
  const before = await grid.boundingBox();

  await page.keyboard.press("Control+f");
  const dialog = page.getByRole("dialog", { name: "Buscar" });
  const box = dialog.getByRole("searchbox", { name: `Buscar en ${SHARES.documentos}` });
  await expect(box).toBeFocused();
  // Flota: el contenido no se mueve.
  expect(await grid.boundingBox()).toEqual(before);

  await page.keyboard.type("notas");
  const results = dialog.getByRole("list", { name: "Resultados" });
  await expect(results).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(results.getByRole("button").first()).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(box).toBeFocused();
  // Intro guarda la búsqueda y pasa al primer resultado; otro Intro lo abre.
  await page.keyboard.press("Enter");
  await expect(results.getByRole("button").first()).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Cerrar visor" })).toBeVisible();

  // Con el visor abierto, Ctrl+F queda para el navegador.
  await page.keyboard.press("Control+f");
  await expect(dialog).toHaveCount(0);

  await page.goto("/");
  await expect(searchButton(page)).toBeVisible();
  await page.keyboard.press("Control+f");
  await dialog.getByRole("list", { name: "Búsquedas recientes" }).getByRole("button", { name: /^notas/ }).click();
  await expect(box).toHaveValue("notas");
  await expect(results).toBeVisible();
  // Clic en el fondo: cierra.
  await page.mouse.click(5, 5);
  await expect(dialog).toHaveCount(0);
});

test("con muchos resultados se llega al último sin que la ventana lo corte", async ({ page }, info) => {
  const names = Array.from({ length: 30 }, (_, i) => `tope-${String(i).padStart(2, "0")}.txt`);
  const folder = testFolder(info, "tope", Object.fromEntries(names.map((name) => [name, "x"])));
  await page.goto(explorerUrl(await shareId(), folder.path));
  const box = await openSearch(page);
  await box.fill("tope-");
  const dialog = page.getByRole("dialog", { name: "Buscar" });
  const last = dialog.getByRole("list", { name: "Resultados" }).getByRole("listitem").last();
  await expect(last).toBeVisible();
  await last.scrollIntoViewIfNeeded();
  expect(await dialog.evaluate((el) => [el.scrollTop, el.scrollHeight - el.clientHeight])).toEqual([0, 0]);
  const panel = (await dialog.boundingBox())!;
  const item = (await last.boundingBox())!;
  expect(item.y + item.height).toBeLessThanOrEqual(panel.y + panel.height);
  expect(panel.y + panel.height).toBeLessThanOrEqual(page.viewportSize()!.height);
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`Inicio: el botón de buscar; abierto cabe en la ventana y pasa axe (${colorScheme})`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.goto("/");
    await expect(page.getByRole("searchbox", { name: /Buscar en/ })).toHaveCount(0);
    const button = searchButton(page);
    // En escritorio parece un campo y dice qué busca; en móvil, la lupa (§115).
    await expect(button).toHaveAccessibleName(isMobile(info) ? "Buscar" : "Buscar archivos y carpetas");
    const size = (await button.boundingBox())!;
    if (isMobile(info)) expect(Math.min(size.width, size.height)).toBeGreaterThanOrEqual(44);

    const box = await openSearch(page);
    const dialog = page.getByRole("dialog", { name: "Buscar" });
    await expectNoSeriousViolations(page, `buscador vacío (${colorScheme})`);
    // De entrada, en todas las carpetas y agrupado; elegir una deja solo la suya.
    await expect(dialog.getByRole("radio", { name: "Todas" })).toBeChecked();
    await box.fill("notas");
    await expect(dialog.getByRole("list", { name: SHARES.documentos })).toBeVisible();
    await expectNoSeriousViolations(page, `resultados en todas (${colorScheme})`);
    // Solo se desplazan los resultados: la barra no se va con ellos.
    expect(await dialog.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
    await dialog.getByRole("radio", { name: SHARES.documentos }).check({ force: true });
    await expect(dialog.getByRole("list", { name: "Resultados" })).toBeVisible();
    await expectNoSeriousViolations(page, `resultados (${colorScheme})`);

    await box.press("Enter");
    await page.keyboard.press("Escape");
    await expect(box).toBeFocused();
    await expect(dialog.getByRole("list", { name: "Búsquedas recientes" })).toBeVisible();
    await expectNoSeriousViolations(page, `búsquedas recientes (${colorScheme})`);
    const panel = (await dialog.boundingBox())!;
    const viewport = page.viewportSize()!;
    expect(panel.x).toBeGreaterThanOrEqual(0);
    expect(panel.x + panel.width).toBeLessThanOrEqual(viewport.width);
    expect(panel.y + panel.height).toBeLessThanOrEqual(viewport.height);

    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(button).toBeFocused();
  });
}
