import { expect, test } from "@playwright/test";
import { explorerUrl, isMobile, row, shareId, testFolder } from "../support/api";
import { SHARES, authFile } from "../support/entorno";

test.use({ storageState: authFile("editora") });

test.beforeEach(({}, info) => {
  test.skip(!isMobile(info), "Solo en el proyecto «móvil»");
});

test("móvil: lista compacta, menú por elemento, pulsación larga y botón flotante", async ({
  page,
}, info) => {
  const folder = testFolder(info, "movil", { "uno.txt": "1\n", "dos.txt": "2\n" });
  await page.goto(explorerUrl(await shareId(), folder.path));
  await expect(row(page, "uno.txt")).toBeVisible();

  // Lista compacta: sin cabeceras de columna y con ordenación aparte.
  await expect(page.getByRole("columnheader")).toHaveCount(0);
  await expect(page.getByLabel("Ordenar por")).toBeVisible();

  // Menú por elemento (hoja inferior) con las acciones de edición.
  await page.getByRole("button", { name: "Acciones de uno.txt" }).click();
  const menu = page.getByRole("menu", { name: "uno.txt" });
  await expect(menu.getByRole("menuitem")).toHaveText([
    "Abrir",
    "Descargar",
    "Renombrar",
    "Mover a…",
    "Eliminar",
  ]);
  await menu.getByRole("menuitem", { name: "Renombrar" }).click();
  const rename = page.getByRole("dialog", { name: /Renombrar/ });
  await expect(rename).toBeVisible();
  await rename.getByRole("button", { name: "Cancelar" }).click();
  await expect(rename).toBeHidden();
  // El foco vuelve al botón «⋯» de la fila.
  await expect(page.getByRole("button", { name: "Acciones de uno.txt" })).toBeFocused();

  // Botón flotante de subida (solo con `editar`): Archivos, Carpeta o Nueva carpeta.
  const fab = page.getByRole("button", { name: "Subir" });
  await expect(fab).toBeVisible();
  // El contenedor del botón es el que flota (position: fixed).
  await expect(fab.locator("..")).toHaveCSS("position", "fixed");
  await fab.click();
  const uploadMenu = page.getByRole("menu", { name: "Subir" });
  await expect(uploadMenu.getByRole("menuitem")).toHaveText(["Archivos", "Carpeta", "Nueva carpeta"]);
  await page.keyboard.press("Escape");
  await expect(uploadMenu).toBeHidden();

  // Pulsación larga: selecciona sin abrir y muestra la barra de selección.
  const target = row(page, "dos.txt");
  const box = (await target.boundingBox())!;
  const point = { clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 };
  await target.dispatchEvent("pointerdown", { ...point, button: 0, pointerType: "touch", isPrimary: true });
  await page.waitForTimeout(700);
  await target.dispatchEvent("pointerup", { ...point, button: 0, pointerType: "touch", isPrimary: true });
  await expect(target).toHaveAttribute("aria-selected", "true");
  const selection = page.getByRole("region", { name: "Selección" });
  await expect(selection.getByText(/1 seleccionado/)).toBeVisible();
  // Con selección, el botón flotante deja sitio a la barra.
  await expect(page.getByRole("button", { name: "Subir" })).toHaveCount(0);
  await selection.getByRole("button", { name: "Quitar selección" }).click();
  await expect(target).toHaveAttribute("aria-selected", "false");
});

test("móvil: el menú principal es una franja de iconos sin carpetas (ADR 0027 §64)", async ({ page }) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Principal" });
  await expect(nav.getByRole("link", { name: "Papelera" })).toBeVisible();
  const viewport = page.viewportSize()!;
  // Sin desplazamiento propio ni de página: todo cabe en una fila.
  expect(await nav.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    viewport.width,
  );
  // Las carpetas no están en la franja: se llega a ellas desde el mosaico del Inicio.
  await expect(nav.getByRole("link", { name: SHARES.fotos })).toHaveCount(0);
  const home = nav.getByRole("link", { name: "Inicio" });
  await expect(home).toHaveAttribute("aria-current", "page");
  await page
    .getByRole("list", { name: "Carpetas compartidas" })
    .getByRole("link", { name: SHARES.fotos })
    .click();
  // Dentro de la carpeta: título y migas dicen dónde se está; Inicio marca la sección.
  await expect(page.getByRole("heading", { name: SHARES.fotos, level: 1 })).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Ruta" }).getByRole("link", { name: SHARES.fotos }),
  ).toHaveAttribute("aria-current", "page");
  await expect(home).toHaveAttribute("aria-current", "true");
  await expect(home.getByText("Inicio")).toBeVisible();
  await home.click();
  await expect(page).toHaveURL(/\/$/);
});
