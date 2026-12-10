import { expect, test, type Page } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { explorerUrl, row, shareId, testFolder } from "../support/api";
import { authFile } from "../support/entorno";

test.use({ storageState: authFile("editora") });

function panel(page: Page) {
  return page.getByRole("region", { name: "Subidas" });
}

test("subida con conflicto: el diálogo ofrece renombrar y se publica con nombre libre", async ({
  page,
}, info) => {
  const folder = testFolder(info, "subida-conflicto", { "informe.txt": "versión original\n" });
  await page.goto(explorerUrl(await shareId(), folder.name));
  await expect(row(page, "informe.txt")).toBeVisible();

  await page.getByTestId("subir-archivos").setInputFiles({
    name: "informe.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("versión nueva\n"),
  });
  const dialog = page.getByRole("dialog", { name: "Ya existe «informe.txt»" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Renombrar" })).toBeFocused();
  await dialog.getByRole("button", { name: "Renombrar" }).click();
  await expect(dialog).toBeHidden();

  await expect(panel(page).getByText("Completado · subido como «informe (1).txt»")).toBeVisible();
  await expect(row(page, "informe (1).txt")).toBeVisible();
  // El original no se toca.
  expect(readFileSync(join(folder.dir, "informe.txt"), "utf8")).toBe("versión original\n");
  expect(readFileSync(join(folder.dir, "informe (1).txt"), "utf8")).toBe("versión nueva\n");
});

test("las subidas continúan al navegar entre pantallas", async ({ page }, info) => {
  const folder = testFolder(info, "subida-navegando");
  // El PATCH de tus queda retenido hasta que la prueba lo suelta: la subida sigue
  // «en curso» mientras se navega a la Papelera y se vuelve.
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let patched = false;
  await page.route("**/api/v1/uploads/**", async (route) => {
    if (route.request().method() === "PATCH") {
      patched = true;
      await gate;
    }
    await route.continue();
  });

  await page.goto(explorerUrl(await shareId(), folder.name));
  await expect(page.getByText("Esta carpeta está vacía")).toBeVisible();
  const size = 2 * 1024 * 1024;
  await page.getByTestId("subir-archivos").setInputFiles({
    name: "grande.bin",
    mimeType: "application/octet-stream",
    buffer: Buffer.alloc(size, 7),
  });
  await expect(panel(page).getByText("grande.bin")).toBeVisible();
  await expect.poll(() => patched).toBe(true);

  const nav = page.getByRole("navigation", { name: "Principal" });
  await expect(nav.getByRole("button", { name: /Transferencias.*1 activa/ })).toBeVisible();
  // El contador (con texto sr-only) no ensancha la página en el teléfono.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()!.width,
  );
  await nav.getByRole("link", { name: "Papelera" }).click();
  await expect(page.getByRole("heading", { name: "Papelera", level: 1 })).toBeVisible();
  await expect(panel(page).getByText("grande.bin")).toBeVisible();
  await expect(panel(page).getByText("Completado")).toHaveCount(0);

  // «Transferencias» despliega el panel aunque se haya minimizado.
  await panel(page).getByRole("button", { name: "Minimizar el panel de subidas" }).click();
  await nav.getByRole("button", { name: /Transferencias/ }).click();
  await expect(panel(page)).toBeFocused();
  await expect(panel(page).getByText("grande.bin")).toBeVisible();

  await page.goBack();
  // El título es la carpeta actual (la de la prueba).
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(folder.name);
  release();
  await expect(panel(page).getByText("Completado", { exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await expect(row(page, "grande.bin")).toBeVisible();
  expect(existsSync(join(folder.dir, "grande.bin"))).toBe(true);
  expect(readFileSync(join(folder.dir, "grande.bin")).length).toBe(size);
});
