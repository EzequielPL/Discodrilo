import { expect, test } from "@playwright/test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { API, apiAs, explorerUrl, isMobile, row, shareId, testFolder } from "../support/api";
import { SHARES, authFile } from "../support/entorno";

test.use({ storageState: authFile("editora") });

test("borrar a la papelera y restaurar", async ({ page }, info) => {
  const folder = testFolder(info, "papelera", { "borrame.txt": "contenido\n", "queda.txt": "x\n" });
  const file = "borrame.txt";
  await page.goto(explorerUrl(await shareId(), folder.path));
  await expect(row(page, file)).toBeVisible();

  if (isMobile(info)) {
    await page.getByRole("button", { name: `Acciones de ${file}` }).click();
    await page.getByRole("menuitem", { name: "Eliminar" }).click();
  } else {
    await row(page, file).click();
    await page.getByRole("toolbar", { name: "Acciones" }).getByRole("button", { name: "Eliminar" }).click();
  }
  const dialog = page.getByRole("dialog", { name: `Eliminar «${file}»` });
  await expect(dialog.getByText("se moverá a la papelera")).toBeVisible();
  // Sin rol de admin no existe la variante definitiva.
  await expect(dialog.getByText("Eliminar definitivamente")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Mover a la papelera" }).click();
  await expect(page.getByText(`«${file}» se movió a la papelera.`)).toBeVisible();
  await expect(row(page, file)).toHaveCount(0);
  expect(existsSync(join(folder.dir, file))).toBe(false);

  await page
    .getByRole("navigation", { name: "Principal" })
    .getByRole("link", { name: "Papelera" })
    .click();
  // Aviso visible de la purga automática (RF-8).
  await expect(page.getByText(/Puedes restaurar lo que elimines durante 30 días/)).toBeVisible();
  const location = `Ubicación original: ${SHARES.documentos}/${folder.path}`;
  const item = page
    .getByRole("list", { name: "Elementos en la papelera" })
    .getByRole("listitem")
    .filter({ hasText: location });
  await expect(item).toBeVisible();
  await expect(item).toContainText(file);
  await expect(item.getByText("Eliminado por editora")).toBeVisible();
  await expect(item.getByText(/Se elimina en (29|30) días/)).toBeVisible();
  // Sin rol de admin no hay borrado definitivo.
  await expect(item.getByRole("button", { name: /Eliminar definitivamente/ })).toHaveCount(0);
  await item.getByRole("button", { name: `Restaurar ${file}` }).click();
  await expect(
    page.getByText(`Se restauró «${file}» en «${SHARES.documentos}/${folder.path}».`),
  ).toBeVisible();
  await expect(item).toHaveCount(0);

  expect(existsSync(join(folder.dir, file))).toBe(true);
  await page.goto(explorerUrl(await shareId(), folder.path));
  await expect(row(page, file)).toBeVisible();
});

test.describe("admin", () => {
  test.use({ storageState: authFile("admin") });

  test("borrado definitivo con el botón de icono y confirmación", async ({ page }, info) => {
    // Subcarpeta de la carpeta de la otra prueba: sin carpetas nuevas en la raíz
    // de Documentos (en móvil empujarían `notas.txt` fuera de la lista visible).
    const base = testFolder(info, "papelera");
    const folder = { name: `${base.path}/definitivo`, dir: join(base.dir, "definitivo") };
    mkdirSync(folder.dir, { recursive: true });
    writeFileSync(join(folder.dir, "uno.txt"), "1\n");
    writeFileSync(join(folder.dir, "dos.txt"), "2\n");
    const id = await shareId();
    const { api, csrf } = await apiAs("admin");
    const moved = await api.post(`${API}/shares/${id}/trash`, {
      headers: { "X-CSRF-Token": csrf },
      data: { paths: [`${folder.name}/uno.txt`, `${folder.name}/dos.txt`] },
    });
    expect(moved.ok()).toBe(true);
    await api.dispose();

    // Abre con todas: «Vaciar papelera» las abarca. Se cancela, porque las demás
    // pruebas usan la misma papelera.
    await page.goto("/papelera");
    const filter = page.getByRole("radiogroup", { name: "Filtrar por carpeta" });
    await expect(filter.getByRole("radio", { name: /^Todas/ })).toBeChecked();
    const empty = page.getByRole("button", { name: "Vaciar papelera" });
    await empty.click();
    const emptyAll = page.getByRole("dialog", { name: "Vaciar la papelera de todas las carpetas" });
    await expect(emptyAll.getByText("No se puede deshacer.")).toBeVisible();
    await expect(emptyAll.getByRole("button", { name: "Vaciar todo" })).toBeVisible();
    await emptyAll.getByRole("button", { name: "Cancelar" }).click();
    await expect(emptyAll).toHaveCount(0);
    const chip = filter.locator("label", { hasText: SHARES.documentos });
    if (isMobile(info)) expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await chip.click();
    await expect(filter.getByRole("radio", { name: new RegExp(`^${SHARES.documentos}`) })).toBeChecked();
    await expect(page).toHaveURL(new RegExp(`/papelera\\?share=${id}$`));
    // Con una carpeta elegida, solo la suya.
    await empty.click();
    const emptyOne = page.getByRole("dialog", { name: "Vaciar papelera" });
    await expect(emptyOne).toContainText(`la papelera de «${SHARES.documentos}»`);
    await emptyOne.getByRole("button", { name: "Cancelar" }).click();
    await expect(emptyOne).toHaveCount(0);
    const items = page
      .getByRole("list", { name: "Elementos en la papelera" })
      .getByRole("listitem")
      .filter({ hasText: `Ubicación original: ${SHARES.documentos}/${folder.name}` });
    await expect(items).toHaveCount(2);
    const item = items.filter({ hasText: "uno.txt" });

    // «Restaurar» es la acción visible; el borrado definitivo, un icono con nombre accesible.
    await expect(item.getByRole("button", { name: "Restaurar uno.txt" })).toHaveText("Restaurar");
    const purge = item.getByRole("button", { name: "Eliminar definitivamente «uno.txt»" });
    await expect(purge).toHaveAttribute("title", "Eliminar definitivamente «uno.txt»");
    await expect(purge).toHaveText("");
    // Móvil: ambas acciones en una sola fila y con área táctil de 44 px.
    const restoreBox = (await item.getByRole("button", { name: "Restaurar uno.txt" }).boundingBox())!;
    const purgeBox = (await purge.boundingBox())!;
    expect(Math.abs(restoreBox.y - purgeBox.y)).toBeLessThan(2);
    if (isMobile(info)) {
      expect(restoreBox.height).toBeGreaterThanOrEqual(44);
      expect(purgeBox.height).toBeGreaterThanOrEqual(44);
      expect(purgeBox.width).toBeGreaterThanOrEqual(44);
    }

    await purge.click();
    const dialog = page.getByRole("dialog", { name: "Eliminar «uno.txt» definitivamente" });
    await expect(dialog.getByText("No se puede deshacer.")).toBeVisible();
    await dialog.getByRole("button", { name: "Eliminar definitivamente" }).click();
    await expect(page.getByText("«uno.txt» se eliminó definitivamente.")).toBeVisible();
    await expect(items).toHaveCount(1);
  });
});
