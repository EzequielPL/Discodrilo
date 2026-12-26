// Carpetas y discos (RF-13): el admin elige en Ajustes qué se comparte y se nota al
// momento, sin reiniciar. Cada proyecto usa su propio disco (`DISKS`).

import { expect, test, type Browser, type Page } from "@playwright/test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { API, apiAs, explorerUrl, isMobile, row } from "../support/api";
import { expectNoSeriousViolations } from "../support/axe";
import { DISKS, SHARES, SHARES_DIR, authFile } from "../support/entorno";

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

const PASSWORD = "clave-propia-e2e";

/** Borra las cuentas propias de la prueba, también las de un intento anterior. */
async function removeUsers(usernames: string[]) {
  const { api, csrf } = await apiAs("admin");
  const { users } = (await (await api.get(`${API}/admin/users`)).json()) as {
    users: { id: string; username: string }[];
  };
  for (const user of users.filter((item) => usernames.includes(item.username))) {
    await api.delete(`${API}/admin/users/${user.id}`, { headers: { "X-CSRF-Token": csrf } });
  }
  await api.dispose();
}

/** Inicio con la sesión de una cuenta propia, sin tocar las guardadas. */
async function signIn(browser: Browser, username: string): Promise<Page> {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("Usuario").fill(username);
  await page.getByLabel("Contraseña").fill(PASSWORD);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByRole("heading", { name: "Inicio", level: 1 })).toBeVisible();
  return page;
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
    // En las pruebas todo lo montado son carpetas; los discos, en `discos.spec.ts`.
    await expect(added.getByText("Carpeta montada").first()).toBeVisible();
    await expect(mounted).toContainText("Sin añadir");
    // En Windows el servidor no da el espacio.
    await expect(mounted).toContainText(
      process.platform === "win32" ? "Espacio desconocido" : /libres de .+usados/,
    );

    // Con el teclado: el foco sigue a la carpeta abierta.
    const add = page.getByRole("button", { name: "Añadir carpeta" });
    await add.click();
    const dialog = page.getByRole("dialog", { name: "Añadir carpeta" });
    await expect(dialog.getByRole("button", { name: /Documentos.*Ya añadida/ })).toBeEnabled();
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

    // Con algo añadido aún se puede añadir entero (ADR 0034 §12). Una carpeta no se
    // añade dos veces, pero se abre para añadir algo de dentro.
    await add.click();
    await dialog
      .getByRole("button", { name: new RegExp(`${disk}.*Contiene carpetas añadidas`) })
      .click();
    await expect(dialog.getByRole("button", { name: `Añadir «${disk}»` })).toBeEnabled();
    await dialog.getByRole("button", { name: new RegExp(`${folder}.*Ya añadida`) }).click();
    await expect(dialog.getByText(`«${folder}» ya está añadida.`)).toBeVisible();
    await expect(dialog.getByRole("button", { name: `Añadir «${folder}»` })).toBeDisabled();
    await expect(dialog.getByRole("button", { name: "Verano", exact: true })).toBeEnabled();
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

  // ADR 0034 §12. De verdad, sin simular: permisos del servidor y aviso del 409.
  test("lo montado y una carpeta suya, a la vez y con permisos distintos", async ({
    page,
    browser,
  }, info) => {
    const { mount, folder } = isMobile(info) ? DISKS.movil : DISKS.escritorio;
    // Al final de la lista de usuarios, para no mover los que buscan otras pruebas.
    const suffix = isMobile(info) ? "movil" : "escritorio";
    const inner = `zoe-${suffix}`;
    const outer = `zulema-${suffix}`;
    await removeUsers([inner, outer]);
    await reset(mount);
    const { api, csrf } = await apiAs("admin");
    const headers = { "X-CSRF-Token": csrf };
    const create = async (username: string, share_id: string, level: string) => {
      const created = await api.post(`${API}/admin/users`, {
        headers,
        data: { username, password: PASSWORD, role: "user", permissions: [{ share_id, level }] },
      });
      expect(created.status(), `crear ${username}`).toBe(201);
    };
    try {
      const small = await api.post(`${API}/admin/shares`, { headers, data: { mount, path: folder } });
      expect(small.status(), `añadir ${folder}`).toBe(201);
      const folderId = ((await small.json()) as { id: string }).id;

      await page.goto("/admin/ajustes");
      await page.getByRole("button", { name: "Añadir carpeta" }).click();
      const dialog = page.getByRole("dialog", { name: "Añadir carpeta" });
      await dialog.getByRole("button", { name: mount }).click();
      const added = page.waitForResponse(
        (response) =>
          response.url().endsWith("/admin/shares") && response.request().method() === "POST",
      );
      await dialog.getByRole("button", { name: `Añadir «${mount}»` }).click();
      const mountId = ((await (await added).json()) as { id: string }).id;
      await expect(dialog).toBeHidden();
      await create(inner, folderId, "view");
      await create(outer, mountId, "edit");

      // Quien solo tiene la carpeta no ve lo montado, ni por enlace directo.
      const one = await signIn(browser, inner);
      await expect(cards(one).getByRole("listitem")).toHaveText([new RegExp(folder)]);
      await cards(one).getByText(folder, { exact: true }).click();
      await expect(row(one, "Verano")).toBeVisible();
      const forbidden = await one.request.get(`${API}/shares/${mountId}/entries`);
      expect(forbidden.status()).toBe(403);
      await one.context().close();

      // Quien tiene lo montado entra en la carpeta, pero no la cambia: se comparte aparte.
      const all = await signIn(browser, outer);
      await expect(cards(all).getByRole("listitem")).toHaveText([new RegExp(mount)]);
      await all.goto(explorerUrl(mountId));
      const target = row(all, folder);
      const act = async (action: string) => {
        await expect(target).toBeVisible();
        if (isMobile(info)) await target.getByRole("button", { name: `Acciones de ${folder}` }).click();
        else await target.click({ button: "right" });
        await all.getByRole("menuitem", { name: action }).click();
      };
      await act("Renombrar");
      const rename = all.getByRole("dialog", { name: "Renombrar" });
      await rename.getByRole("textbox").fill("Otro nombre");
      await rename.getByRole("button", { name: "Renombrar" }).click();
      await expect.soft(rename.getByText(/también se comparte por separado/)).toBeVisible();
      await rename.getByRole("button", { name: "Cancelar" }).click();
      await act("Eliminar");
      const remove = all.getByRole("dialog", { name: `Eliminar «${folder}»` });
      await remove.getByRole("button", { name: "Mover a la papelera" }).click();
      await expect(all.getByText(/también se comparte por separado/)).toBeVisible();
      await all.reload();
      await expect(target).toBeVisible();
      expect(existsSync(join(SHARES_DIR, mount, folder, "Verano"))).toBe(true);
      await all.context().close();

      // Al quitar la carpeta se avisa de que lo montado la sigue enseñando.
      const item = region(page, "Carpetas")
        .getByRole("listitem")
        .filter({ hasText: `${mount} › ${folder}` });
      await item.getByRole("button", { name: /^Quitar/ }).click();
      const confirm = page.getByRole("dialog", { name: `Quitar «${folder}»` });
      await expect(
        confirm.getByText(`quien tenga acceso a «${mount}» la seguirá viendo ahí dentro.`),
      ).toBeVisible();
      await confirm.getByRole("button", { name: "Cancelar" }).click();
    } finally {
      await api.dispose();
      await removeUsers([inner, outer]);
      await reset(mount);
    }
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
