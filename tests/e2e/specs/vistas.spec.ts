// Vistas de las carpetas y selección sin casillas (ADR 0027 §103 y §109): tarjetas o
// tabla propia, con los archivos siempre en la suya.

import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  explorerUrl,
  isMobile,
  longPress,
  row,
  shareId,
  testFolder,
  useView,
} from "../support/api";
import { expectNoSeriousViolations } from "../support/axe";
import { authFile } from "../support/entorno";

test.use({ storageState: authFile("editora") });

const VIEWS = ["cuadricula", "lista"] as const;
const FOLDERS = ["1 enero", "2 febrero", "3 marzo", "4 abril"];

const view = (page: Page) => page.getByRole("radiogroup", { name: "Vista" });
const grid = (page: Page, name: string) => page.getByRole("grid", { name, exact: true });
const mark = (target: Locator) => target.locator('[data-icon="selected"]');

/** Carpeta propia con las subcarpetas `folders` y dos archivos. */
function mixedFolder(info: TestInfo, base: string, folders = FOLDERS) {
  const folder = testFolder(info, base, { "5 a.txt": "a\n", "6 b.txt": "b\n" });
  for (const name of folders) mkdirSync(join(folder.dir, name), { recursive: true });
  return folder;
}

/** Lo seleccionado es justo `names`, y se nota: marca en las carpetas y casilla en los archivos. */
async function expectSelected(page: Page, names: string[]) {
  await expect(page.locator('[role="row"][aria-selected="true"]')).toHaveCount(names.length);
  for (const name of names) {
    const target = row(page, name);
    await expect(target).toHaveAttribute("aria-selected", "true");
    if (name.endsWith(".txt")) await expect(target.getByRole("checkbox")).toBeChecked();
    else await expect(mark(target)).toBeVisible();
  }
  const folders = names.filter((name) => !name.endsWith(".txt"));
  await expect(page.locator('[data-icon="selected"]')).toHaveCount(folders.length);
}

async function expectNoOverflow(page: Page, screen: string) {
  const over = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(over, `${screen} no desborda`).toBeLessThanOrEqual(0);
}

test("cuadrícula al empezar, «Ver las N carpetas» y la vista elegida se recuerda", async ({
  page,
}, info) => {
  const names = Array.from({ length: 10 }, (_, i) => `carpeta ${String(i + 1).padStart(2, "0")}`);
  const folder = mixedFolder(info, "vistas", names);
  const other = mixedFolder(info, "vistas-otra");
  mkdirSync(join(folder.dir, names[0], "dentro"), { recursive: true });
  const id = await shareId();
  await page.goto(explorerUrl(id, folder.path));

  await expect(view(page).getByRole("radio", { name: "Cuadrícula" })).toBeChecked();
  const cards = grid(page, `Carpetas de ${folder.name}`);
  const files = grid(page, `Archivos de ${folder.name}`);
  const limit = isMobile(info) ? 4 : 8;
  await expect(cards.getByRole("row")).toHaveCount(limit);
  // Los archivos siguen en tabla, debajo y sin carpetas.
  await expect(files.getByRole("checkbox", { name: /\.txt$/ })).toHaveCount(2);
  await expect(files.getByRole("columnheader")).toHaveCount(isMobile(info) ? 0 : 5);
  await expect(files.getByText(/^carpeta/)).toHaveCount(0);
  const bottom = (await cards.boundingBox())!;
  expect((await files.boundingBox())!.y).toBeGreaterThanOrEqual(bottom.y + bottom.height);

  // Se despliegan todas y el foco sigue por la primera que aparece.
  const all = page.getByRole("button", { name: "Ver las 10 carpetas" });
  await expect(all).toHaveAttribute("aria-expanded", "false");
  await all.click();
  await expect(cards.getByRole("row")).toHaveCount(10);
  await expect(row(page, names[limit])).toBeFocused();
  const less = page.getByRole("button", { name: "Ver menos" });
  await expect(less).toHaveAttribute("aria-expanded", "true");
  await less.click();
  await expect(cards.getByRole("row")).toHaveCount(limit);
  await expect(all).toBeInViewport();

  // Lista: las carpetas en su propia tabla, plegadas igual (§111); la de archivos no cambia.
  await view(page).getByTitle("Lista").click();
  await expect(page.getByRole("grid")).toHaveCount(2);
  await expect(cards.locator('[data-index="0"]')).toContainText(names[0]);
  const rows = cards.locator("[data-index]");
  await expect(rows).toHaveCount(8);
  await all.click();
  await expect(cards.getByText(names[9], { exact: true })).toBeAttached();
  await expect(row(page, names[8])).toBeFocused();
  await less.click();
  await expect(rows).toHaveCount(8);
  await expect(cards.getByRole("columnheader")).toHaveCount(isMobile(info) ? 0 : 2);
  await expect(cards.getByRole("checkbox")).toHaveCount(0);
  await files.scrollIntoViewIfNeeded();
  await expect(files.getByRole("checkbox", { name: /\.txt$/ })).toHaveCount(2);
  await expect(files.getByRole("columnheader")).toHaveCount(isMobile(info) ? 0 : 5);
  await expect(files.getByText(/^carpeta/)).toHaveCount(0);
  if (!isMobile(info)) {
    // «Modificado», una debajo de la otra.
    const left = async (table: Locator) =>
      (await table.getByRole("columnheader", { name: "Modificado" }).boundingBox())!.x;
    expect(Math.abs((await left(cards)) - (await left(files)))).toBeLessThan(1);
  }

  await page.reload();
  await expect(cards.locator('[data-index="0"]')).toBeVisible();
  await expect(view(page).getByRole("radio", { name: "Lista" })).toBeChecked();
  await page.goto(explorerUrl(id, other.path));
  await expect(grid(page, `Carpetas de ${other.name}`)).toBeVisible();
  await expect(view(page).getByRole("radio", { name: "Lista" })).toBeChecked();
  await view(page).getByTitle("Cuadrícula").click();
  await expect(view(page).getByRole("radio", { name: "Cuadrícula" })).toBeChecked();
  await expect(grid(page, `Carpetas de ${other.name}`)).toBeVisible();

  // Sin archivos debajo se ven todas, en las dos vistas y sin botón (§120).
  const only = testFolder(info, "vistas-solo-carpetas", {});
  for (const name of names) mkdirSync(join(only.dir, name), { recursive: true });
  await page.goto(explorerUrl(id, only.path));
  const onlyFolders = grid(page, `Carpetas de ${only.name}`).locator("[data-index]");
  for (const title of ["Lista", "Cuadrícula"]) {
    await view(page).getByTitle(title).click();
    await expect(onlyFolders).toHaveCount(10);
    await expect(page.getByRole("button", { name: /^Ver / })).toHaveCount(0);
  }

  // En una carpeta vacía no hay nada que cambiar, ni sin subcarpetas (§131).
  await page.goto(explorerUrl(id, `${other.path}/${FOLDERS[0]}`));
  await expect(page.getByText("Esta carpeta está vacía")).toBeVisible();
  await expect(view(page)).toHaveCount(0);
  const plain = testFolder(info, "vistas-solo-archivos", { "a.txt": "a\n" });
  await page.goto(explorerUrl(id, plain.path));
  await expect(row(page, "a.txt")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Orden:/ })).toBeVisible();
  await expect(view(page)).toHaveCount(0);
});

/** Un clic en el nombre abre (ADR 0027 §142): para seleccionar, la esquina. */
const BLANK = { position: { x: 8, y: 8 } };

test("ventana baja: dos líneas de carpetas con su propio desplazamiento (§151)", async ({
  page,
}, info) => {
  test.skip(isMobile(info), "En móvil hay un solo desplazamiento");
  const names = Array.from({ length: 8 }, (_, i) => `carpeta ${i + 1}`);
  const folder = mixedFolder(info, "ventana-baja", names);
  for (let i = 1; i <= 4; i += 1) writeFileSync(join(folder.dir, `7 más ${i}.txt`), "x\n");
  const cards = grid(page, `Carpetas de ${folder.name}`);
  const files = grid(page, `Archivos de ${folder.name}`);
  const zone = cards.locator("..");
  const inner = () =>
    zone.evaluate((node) => ({ over: node.scrollHeight - node.clientHeight, top: node.scrollTop }));
  const fits = (child: Locator, parent: Locator) => async () => {
    const [a, b] = [(await child.boundingBox())!, (await parent.boundingBox())!];
    return a.y >= b.y - 1 && a.y + a.height <= b.y + b.height + 1;
  };

  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto(explorerUrl(await shareId(), folder.path));
  await expect(cards.getByRole("row")).toHaveCount(8);
  await expect.poll(async () => (await inner()).over).toBeGreaterThan(0);
  await expectNoOverflow(page, "ventana baja");
  // Tampoco dentro de la caja del listado.
  const box = page.locator("div:has(> [data-testid=hueco-avisos])");
  expect(await box.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);

  // La barra del listado no se ve en reposo: solo con el ratón encima (§152).
  const thumb = () =>
    box.evaluate((node) => getComputedStyle(node, "::-webkit-scrollbar-thumb").backgroundColor);
  await page.mouse.move(1, 1);
  await expect.poll(thumb).toBe("rgba(0, 0, 0, 0)");
  await row(page, "5 a.txt").hover();
  await expect.poll(thumb).not.toBe("rgba(0, 0, 0, 0)");

  // El teclado llega a la última carpeta y sale a los archivos; la vista la acompaña.
  await row(page, names[0]).focus();
  for (let i = 0; i < 2; i += 1) await page.keyboard.press("ArrowDown");
  await expect(row(page, names[6])).toBeFocused();
  await expect.poll(fits(row(page, names[6]), zone)).toBe(true);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  await expect(row(page, "5 a.txt")).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.press("Home");
  await expect(row(page, names[0])).toBeFocused();
  await expect.poll(async () => (await inner()).top).toBe(0);
  await expect(page.getByRole("heading", { name: "Carpetas" })).toBeInViewport();

  // La rueda, sobre las carpetas, las mueve solo a ellas.
  const before = (await files.boundingBox())!.y;
  await row(page, names[0]).hover();
  await page.mouse.wheel(0, 60);
  await expect.poll(async () => (await inner()).top).toBeGreaterThan(0);
  expect((await files.boundingBox())!.y).toBe(before);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await expectNoSeriousViolations(page, `carpetas en ventana baja (${colorScheme})`);
  }

  // Con sitio de sobra se ven todas.
  await page.setViewportSize({ width: 1024, height: 1100 });
  await expect.poll(async () => (await inner()).over).toBe(0);
  await page.setViewportSize({ width: 1366, height: 768 });
  await expect.poll(async () => (await inner()).over).toBe(0);
});

for (const mode of VIEWS) {
  test(`escritorio: carpetas con el ratón y el teclado, sin casillas (${mode})`, async ({
    page,
  }, info) => {
    test.skip(isMobile(info), "En móvil se elige con el dedo");
    await useView(page, mode);
    const folder = mixedFolder(info, `seleccion-${mode}`);
    await page.goto(explorerUrl(await shareId(), folder.path));
    const [enero, febrero, marzo, abril] = FOLDERS.map((name) => row(page, name));
    const toolbar = page.getByRole("toolbar", { name: "Acciones" });
    await expect(enero).toBeVisible();
    await expect(page.getByRole("checkbox", { name: /^Seleccionar \d \p{L}+$/u })).toHaveCount(0);
    await expect(page.getByRole("checkbox", { name: /\.txt$/ })).toHaveCount(2);
    const before = { bar: await toolbar.boundingBox(), last: await abril.boundingBox() };

    await enero.click(BLANK);
    await expectSelected(page, ["1 enero"]);
    // Nada se mueve al salir las acciones, que ocupan el sitio de «Vista».
    await expect(toolbar.getByRole("group", { name: "Selección" })).toBeVisible();
    await expect(view(page)).toHaveCount(0);
    expect(await toolbar.boundingBox()).toEqual(before.bar);
    expect(await abril.boundingBox()).toEqual(before.last);

    await marzo.click({ modifiers: ["ControlOrMeta"] });
    await expectSelected(page, ["1 enero", "3 marzo"]);
    await enero.click({ modifiers: ["ControlOrMeta"] });
    await expectSelected(page, ["3 marzo"]);
    await febrero.click(BLANK);
    await abril.click({ modifiers: ["Shift"] });
    await expectSelected(page, ["2 febrero", "3 marzo", "4 abril"]);
    // El rango pasa de las carpetas a los archivos.
    await row(page, "5 a.txt").click({ modifiers: ["Shift"] });
    await expectSelected(page, ["2 febrero", "3 marzo", "4 abril", "5 a.txt"]);
    await page.keyboard.press("Escape");
    await expectSelected(page, []);
    await expect(view(page)).toBeVisible();

    // La casilla de la cabecera es solo de los archivos.
    const every = page.getByRole("checkbox", { name: "Seleccionar todos los archivos" });
    await every.check();
    await expectSelected(page, ["5 a.txt", "6 b.txt"]);
    await every.uncheck();
    await expectSelected(page, []);

    await enero.click(BLANK);
    await page.keyboard.press(mode === "cuadricula" ? "ArrowRight" : "ArrowDown");
    await expect(febrero).toBeFocused();
    await expectSelected(page, ["2 febrero"]);
    await page.keyboard.press("Shift+End");
    await expectSelected(page, ["2 febrero", "3 marzo", "4 abril", "5 a.txt", "6 b.txt"]);
    await page.keyboard.press("ControlOrMeta+a");
    await expectSelected(page, [...FOLDERS, "5 a.txt", "6 b.txt"]);
    await page.keyboard.press("Home");
    await expect(enero).toBeFocused();
    await expectSelected(page, ["1 enero"]);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("1 enero");
    // El doble clic, en `explorador.spec.ts`, también en ventanas estrechas.
  });

  test(`móvil: pulsación larga, toques y «Seleccionar» del menú (${mode})`, async ({
    page,
  }, info) => {
    test.skip(!isMobile(info), "Solo en móvil");
    await useView(page, mode);
    const folder = mixedFolder(info, `seleccion-${mode}`);
    await page.goto(explorerUrl(await shareId(), folder.path));
    const [enero, febrero, marzo] = FOLDERS.map((name) => row(page, name));
    await expect(enero).toBeVisible();

    await longPress(page, enero);
    await expectSelected(page, ["1 enero"]);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(folder.name);
    // Playwright no envía el clic que el navegador da al soltar: se envía aquí.
    await enero.dispatchEvent("click");
    await expectSelected(page, ["1 enero"]);
    await febrero.tap();
    await expectSelected(page, ["1 enero", "2 febrero"]);
    await enero.tap();
    await febrero.tap();
    await expectSelected(page, []);

    // Lo mismo sin gestos, desde «⋯».
    const menu = page.getByRole("menu");
    await marzo.getByRole("button", { name: "Acciones de 3 marzo" }).tap();
    await menu.getByRole("menuitem", { name: "Seleccionar", exact: true }).tap();
    await expectSelected(page, ["3 marzo"]);
    await expect(page.getByRole("region", { name: "Selección" })).toBeVisible();
    await marzo.getByRole("button", { name: "Acciones de 3 marzo" }).tap();
    await menu.getByRole("menuitem", { name: "Quitar de la selección" }).tap();
    await expectSelected(page, []);

    await marzo.tap();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("3 marzo");
  });

  for (const colorScheme of ["light", "dark"] as const) {
    test(`axe con una carpeta seleccionada y sin desbordar (${mode}, ${colorScheme})`, async ({
      page,
    }, info) => {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await useView(page, mode);
      const folder = mixedFolder(info, `axe-${mode}-${colorScheme}`);
      for (const width of isMobile(info) ? [320, 390] : [768, 1280]) {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(explorerUrl(await shareId(), folder.path));
        await expect(row(page, "1 enero")).toBeVisible();
        await expectNoOverflow(page, `${mode} a ${width} px`);
        if (isMobile(info)) await longPress(page, row(page, "1 enero"));
        else await row(page, "1 enero").click(BLANK);
        await expectSelected(page, ["1 enero"]);
        await expectNoOverflow(page, `${mode} con selección a ${width} px`);
      }
      await expectNoSeriousViolations(page, `${mode} con selección (${colorScheme})`);
    });
  }
}
