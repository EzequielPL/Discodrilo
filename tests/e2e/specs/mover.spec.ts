import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { actOn, explorerUrl, isMobile, row, shareId, testFolder } from "../support/api";
import { expectNoSeriousViolations } from "../support/axe";
import { SHARES, authFile } from "../support/entorno";

test.use({ storageState: authFile("editora") });

/** «Mover a…» de `name` hasta la subcarpeta `destino` de la carpeta de la prueba. */
async function moveToSubfolder(page: Page, info: TestInfo, name: string, folder: string) {
  await actOn(page, info, name, isMobile(info) ? "Mover a…" : "Mover");
  const dialog = page.getByRole("dialog", { name: `Mover «${name}»` });
  for (const step of ["Proyectos", folder, "destino"]) {
    await dialog.getByRole("button", { name: step, exact: true }).click();
  }
  await dialog.getByRole("button", { name: "Mover aquí" }).click();
}

test("mover y «Deshacer», también a donde ya hay otro con ese nombre", async ({ page }, info) => {
  const folder = testFolder(info, "mover", { "acta.txt": "la que muevo\n", "libre.txt": "x\n" });
  const inTarget = (name: string) => join(folder.dir, "destino", name);
  mkdirSync(join(folder.dir, "destino"), { recursive: true });
  writeFileSync(inTarget("acta.txt"), "la que estaba\n");
  const place = `«${SHARES.documentos}/${folder.path}»`;
  const target = `«${SHARES.documentos}/${folder.path}/destino»`;
  const undo = page.getByRole("button", { name: "Deshacer" });
  await page.goto(explorerUrl(await shareId(), folder.path));
  await expect(row(page, "acta.txt")).toBeVisible();

  // Con el nombre libre, se mueve y se puede deshacer (ADR 0027 §126).
  await moveToSubfolder(page, info, "libre.txt", folder.name);
  await expect(page.getByText(`«libre.txt» se movió a ${target}.`)).toBeVisible();
  await expect(row(page, "libre.txt")).toHaveCount(0);
  expect(existsSync(inTarget("libre.txt"))).toBe(true);
  await undo.click();
  await expect(page.getByText(`«libre.txt» volvió a ${place}.`)).toBeVisible();
  await expect(row(page, "libre.txt")).toBeVisible();
  expect(existsSync(inTarget("libre.txt"))).toBe(false);

  // Ocupado: no se mueve nada hasta elegir (§125).
  await moveToSubfolder(page, info, "acta.txt", folder.name);
  const taken = page.getByRole("dialog", { name: "Ya existe «acta.txt»" });
  await expect(taken).toContainText("«acta (1).txt»");
  await expect(taken.getByRole("button", { name: "Guardar los dos" })).toBeFocused();
  expect(existsSync(join(folder.dir, "acta.txt"))).toBe(true);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await expectNoSeriousViolations(page, `mover con el nombre ocupado (${colorScheme})`);
  }
  await taken.getByRole("button", { name: "Guardar los dos" }).click();
  await expect(
    page.getByText(`«acta.txt» se movió a ${target} como «acta (1).txt».`),
  ).toBeVisible();
  expect(readFileSync(inTarget("acta.txt"), "utf8")).toBe("la que estaba\n");
  expect(readFileSync(inTarget("acta (1).txt"), "utf8")).toBe("la que muevo\n");

  // Vuelve con el nombre que tenía, no con el que se le puso.
  await undo.click();
  await expect(page.getByText(`«acta.txt» volvió a ${place}.`)).toBeVisible();
  await expect(row(page, "acta.txt")).toBeVisible();
  expect(readFileSync(join(folder.dir, "acta.txt"), "utf8")).toBe("la que muevo\n");
  expect(existsSync(inTarget("acta (1).txt"))).toBe(false);
  expect(readFileSync(inTarget("acta.txt"), "utf8")).toBe("la que estaba\n");
});

test("renombrar avisa al perder la extensión, sin impedirlo", async ({ page }, info) => {
  const folder = testFolder(info, "extension", { "foto.jpg": "x\n" });
  await page.goto(explorerUrl(await shareId(), folder.path));
  await actOn(page, info, "foto.jpg", "Renombrar");
  const dialog = page.getByRole("dialog", { name: "Renombrar" });
  const warning = dialog.getByText(/El nombre ya no acaba en «\.jpg»/);
  await dialog.getByRole("textbox").fill("playa.jpg");
  await expect(warning).toHaveCount(0);
  await dialog.getByRole("textbox").fill("playa");
  await expect(warning).toBeVisible();
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await expectNoSeriousViolations(page, `renombrar sin extensión (${colorScheme})`);
  }
  await dialog.getByRole("button", { name: "Renombrar" }).click();
  await expect(row(page, "playa")).toBeVisible();
  expect(existsSync(join(folder.dir, "playa"))).toBe(true);
});
