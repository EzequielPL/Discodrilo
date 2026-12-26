// Carpetas y discos (RF-13): el admin elige en Ajustes qué se comparte y se nota al
// momento, sin reiniciar. Cada proyecto usa su propio disco (`DISKS`).

import { expect, test, type Page } from "@playwright/test";
import { API, apiAs, isMobile } from "../support/api";
import { expectNoSeriousViolations } from "../support/axe";
import { DISKS, SHARES, authFile } from "../support/entorno";

const region = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const cards = (page: Page) => page.getByRole("list", { name: "Carpetas compartidas" });

/** Quita lo que haya dejado añadido de `mount` un intento anterior. */
async function reset(mount: string) {
  const { api, csrf } = await apiAs("admin");
  const { shares } = (await (await api.get(`${API}/admin/shares`)).json()) as {
    shares: { id: string; mount: string }[];
  };
  for (const share of shares.filter((item) => item.mount === mount)) {
    await api.delete(`${API}/admin/shares/${share.id}`, { headers: { "X-CSRF-Token": csrf } });
  }
  await api.dispose();
}

async function expectNoOverflow(page: Page, screen: string) {
  const over = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(over, `${screen} no desborda`).toBeLessThanOrEqual(0);
}

test.describe("admin", () => {
  test.use({ storageState: authFile("admin") });

  test("añadir y quitar una carpeta cambia Inicio sin reiniciar", async ({ page }, info) => {
    const { mount: disk, folder } = isMobile(info) ? DISKS.movil : DISKS.escritorio;
    await reset(disk);
    // Por el menú, sin recargar la página.
    const home = () => page.getByRole("link", { name: "Inicio", exact: true }).first().click();

    // Lo montado no se comparte solo: Inicio dice que está sin añadir.
    await page.goto("/");
    await expect(cards(page).getByText(SHARES.documentos)).toBeVisible();
    await expect(page.getByText(/^Hay \d carpetas? montadas? sin añadir\./)).toBeVisible();
    await page.getByRole("main").getByRole("link", { name: "Ajustes" }).click();

    const added = region(page, "Carpetas").getByRole("list", { name: "Carpetas añadidas" });
    const mounted = region(page, "Discos").getByRole("listitem").filter({ hasText: disk });
    await expect(added.getByText("Disco entero").first()).toBeVisible();
    await expect(mounted).toContainText("Sin añadir");
    // En Windows el servidor no da el espacio.
    await expect(mounted).toContainText(
      process.platform === "win32" ? "Espacio desconocido" : /libres de .+usados/,
    );

    // Con el teclado: el foco sigue a la carpeta abierta.
    const add = page.getByRole("button", { name: "Añadir carpeta" });
    await add.click();
    const dialog = page.getByRole("dialog", { name: "Añadir carpeta" });
    await expect(dialog.getByRole("button", { name: /Documentos.*Ya añadido/ })).toBeDisabled();
    await dialog.getByRole("button", { name: disk }).press("Enter");
    const path = dialog.getByRole("navigation", { name: "Ruta de la carpeta" });
    await expect(path.getByRole("button", { name: disk })).toBeFocused();
    await dialog.getByRole("button", { name: folder, exact: true }).press("Enter");
    await expect(path.getByRole("button", { name: folder })).toBeFocused();
    await expect(dialog.getByText(`«${disk} › ${folder}»`)).toBeVisible();
    await dialog.getByRole("button", { name: `Añadir «${folder}»` }).click();

    await expect(
      page.getByText(`Se añadió «${folder}». Da acceso desde «Usuarios».`),
    ).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(add).toBeFocused();
    const item = added.getByRole("listitem").filter({ hasText: `${disk} › ${folder}` });
    await expect(item).toBeVisible();
    await expect(mounted).not.toContainText("Sin añadir");

    // Un disco con algo añadido no se añade entero, ni una carpeta dos veces.
    await add.click();
    await dialog.getByRole("button", { name: disk }).click();
    await expect(dialog.getByText(/porque contiene carpetas añadidas/)).toBeVisible();
    await expect(dialog.getByRole("button", { name: `Añadir «${disk}»` })).toBeDisabled();
    await expect(dialog.getByRole("button", { name: new RegExp(`${folder}.*Ya añadida`) })).toBeDisabled();
    await dialog.getByRole("button", { name: "Cancelar" }).click();

    await home();
    await cards(page).getByText(folder, { exact: true }).click();
    await expect(page.getByRole("grid").getByText("Verano", { exact: true })).toBeVisible();
    const inside = page.url();

    await home();
    await page.getByRole("main").getByRole("link", { name: "Ajustes" }).click();
    await item.getByRole("button", { name: /^Quitar/ }).click();
    const confirm = page.getByRole("dialog", { name: `Quitar «${folder}»` });
    await expect(confirm.getByText(/^No se borra nada/)).toBeVisible();
    await confirm.getByRole("button", { name: "Quitar carpeta" }).click();
    await expect(page.getByText(`Se quitó «${folder}».`)).toBeVisible();
    await expect(item).toBeHidden();
    await expect(add).toBeFocused();
    await home();
    await expect(cards(page).getByText(SHARES.documentos)).toBeVisible();
    await expect(cards(page).getByText(folder, { exact: true })).toBeHidden();

    // Un enlace guardado a la carpeta quitada lo dice.
    await page.goto(inside);
    await expect(
      page.getByRole("heading", { name: "Esta carpeta compartida no existe" }),
    ).toBeVisible();
  });

  for (const colorScheme of ["light", "dark"] as const) {
    test(`axe en Ajustes, añadir, quitar y bienvenida (${colorScheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await page.goto("/admin/ajustes");
      const disks = page.getByRole("list", { name: "Discos", exact: true });
      const folders = page.getByRole("list", { name: "Carpetas añadidas" });
      await expect(page.getByRole("list", { name: "Discos montados" })).toBeVisible();
      await expect(folders).toBeVisible();
      await expectNoOverflow(page, "Ajustes");
      await expectNoSeriousViolations(page, `Ajustes (${colorScheme})`);

      await page.getByRole("button", { name: "Añadir carpeta" }).click();
      await expect(disks).toBeVisible();
      // Cabe en la ventana.
      const box = (await page.getByRole("dialog").boundingBox())!;
      const { width, height } = page.viewportSize()!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(box.y + box.height).toBeLessThanOrEqual(height);
      await expectNoSeriousViolations(page, `Añadir carpeta (${colorScheme})`);
      await page.keyboard.press("Escape");

      await folders.getByRole("button", { name: /^Quitar/ }).first().click();
      await expect(page.getByRole("dialog", { name: /^Quitar/ })).toBeVisible();
      await expectNoSeriousViolations(page, `Quitar carpeta (${colorScheme})`);

      // El paso de las carpetas sigue disponible para el admin tras el setup.
      await page.goto("/bienvenida/carpetas");
      await expect(disks).toBeVisible();
      await expectNoOverflow(page, "bienvenida");
      await expectNoSeriousViolations(page, `bienvenida, carpetas (${colorScheme})`);
    });
  }
});

test.describe("lector", () => {
  test.use({ storageState: authFile("lector") });

  test("sin ser admin no hay aviso ni se elige qué se comparte", async ({ page }) => {
    await page.goto("/");
    await expect(cards(page).getByText(SHARES.documentos)).toBeVisible();
    await expect(page.getByText(/sin añadir|Más carpetas/)).toHaveCount(0);
    await page.goto("/bienvenida/carpetas");
    await expect(page).toHaveURL(/\/$/);

    const { api, csrf } = await apiAs("lector");
    expect((await api.get(`${API}/admin/disks`)).status()).toBe(403);
    const add = await api.post(`${API}/admin/shares`, {
      headers: { "X-CSRF-Token": csrf },
      data: { mount: SHARES.fotos, path: "" },
    });
    expect(add.status()).toBe(403);
    await api.dispose();
  });
});
