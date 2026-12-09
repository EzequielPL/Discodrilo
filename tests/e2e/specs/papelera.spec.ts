import { expect, test } from "@playwright/test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { explorerUrl, isMobile, row, shareId, testFolder } from "../support/api";
import { SHARES, authFile } from "../support/entorno";

test.use({ storageState: authFile("editora") });

test("borrar a la papelera y restaurar", async ({ page }, info) => {
  const folder = testFolder(info, "papelera", { "borrame.txt": "contenido\n", "queda.txt": "x\n" });
  const file = "borrame.txt";
  await page.goto(explorerUrl(await shareId(), folder.name));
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
  await page.getByLabel("Carpeta compartida").selectOption({ label: SHARES.documentos });
  const item = page
    .getByRole("list", { name: "Elementos en la papelera" })
    .getByRole("listitem")
    .filter({ hasText: `/${folder.name}/${file}` });
  await expect(item).toBeVisible();
  await expect(item.getByText("Borrado por editora")).toBeVisible();
  await expect(item.getByText(/Se borra en (29|30) días/)).toBeVisible();
  await item.getByRole("button", { name: `Restaurar ${file}` }).click();
  await expect(page.getByText(`«${file}» restaurado en «/${folder.name}/${file}».`)).toBeVisible();
  await expect(item).toHaveCount(0);

  expect(existsSync(join(folder.dir, file))).toBe(true);
  await page.goto(explorerUrl(await shareId(), folder.name));
  await expect(row(page, file)).toBeVisible();
});
