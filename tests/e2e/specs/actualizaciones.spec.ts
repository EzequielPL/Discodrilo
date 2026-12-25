// Avisos de versiones nuevas y guía para actualizar (RF-12, ADR 0031). El servidor
// real consulta un GitHub simulado en el que la última versión es la
// instalada (support/servidor.ts); los demás estados se simulan en la respuesta.

import { type Page, type TestInfo, expect, test } from "@playwright/test";
import { expectNoSeriousViolations } from "../support/axe";
import { authFile } from "../support/entorno";

const NEW = "9.9.9";

function status(changes: Record<string, unknown> = {}) {
  return {
    current_version: "1.1.1",
    enabled: true,
    checked_at: "2026-12-24T10:00:00Z",
    latest: {
      version: NEW,
      published_at: "2026-12-23T12:00:00Z",
      url: `https://github.com/EzequielPL/Discodrilo/releases/tag/v${NEW}`,
    },
    update_available: true,
    ...changes,
  };
}

/** Responde a la consulta de versiones con lo que devuelva `current` en cada momento. */
async function simulate(page: Page, current: () => unknown) {
  await page.route("**/api/v1/admin/updates", (route) => route.fulfill({ json: current() }));
}

const isMobile = (info: TestInfo) => info.project.name === "móvil";
const bell = (page: Page) => page.getByRole("button", { name: /^Notificaciones/ });
const panel = (page: Page) => page.getByRole("dialog", { name: "Notificaciones" });

test.describe("admin", () => {
  test.use({ storageState: authFile("admin") });

  test("Ajustes consulta de verdad y guarda el interruptor", async ({ page }, info) => {
    test.skip(isMobile(info), "Cambia un ajuste común: basta en un proyecto");
    await page.goto("/admin/ajustes");
    await expect(page.getByText("Tienes la última versión.")).toBeVisible();
    const toggle = page.getByRole("switch", { name: "Avisar de versiones nuevas" });
    await expect(toggle).toBeChecked();
    await toggle.click();
    await expect(toggle).not.toBeChecked();
    await page.reload();
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await expect(toggle).toBeChecked();
  });

  for (const colorScheme of ["light", "dark"] as const) {
    test(`aviso, panel, órdenes y Ajustes (${colorScheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await simulate(page, () => status());
      await page.goto("/cuenta");
      const toast = page.getByTestId("toasts-polite");
      await expect(toast).toContainText(`Discodrilo ${NEW} disponible`);
      await expect(bell(page)).toHaveAccessibleName("Notificaciones 1 nueva");
      await expectNoSeriousViolations(page, `aviso de versión (${colorScheme})`);

      await toast.getByRole("button", { name: "Ver" }).click();
      await expect(panel(page)).toContainText("Tienes la 1.1.1");
      await expect(bell(page)).toHaveAccessibleName("Notificaciones");
      await expect(toast).toBeEmpty();
      // Entero dentro de la ventana y por encima del contenido.
      const box = (await panel(page).boundingBox())!;
      const viewport = page.viewportSize()!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
      await expectNoSeriousViolations(page, `notificaciones (${colorScheme})`);

      await panel(page).getByRole("button", { name: "Cómo actualizar" }).click();
      const howTo = page.getByRole("dialog", { name: `Actualizar a Discodrilo ${NEW}` });
      // Se abre por el principio, cabe en la ventana y se desplaza hasta el final.
      await expect(howTo.getByRole("textbox", { name: "Guardar una copia" })).toBeInViewport();
      const guide = (await howTo.boundingBox())!;
      expect(guide.y).toBeGreaterThanOrEqual(0);
      expect(guide.y + guide.height).toBeLessThanOrEqual(viewport.height);
      expect(
        await howTo.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth),
      ).toBe(true);
      // Ninguna orden queda cortada dentro de su campo.
      for (const command of await howTo.getByRole("textbox").all()) {
        expect(await command.evaluate((field) => field.scrollHeight <= field.clientHeight)).toBe(
          true,
        );
      }
      await expectNoSeriousViolations(page, `cómo actualizar (${colorScheme})`);
      const done = howTo.getByRole("button", { name: "Entendido" });
      await done.scrollIntoViewIfNeeded();
      await expect(done).toBeInViewport();
      await page.keyboard.press("Escape");
      await expect(howTo).toHaveCount(0);
      await expect(bell(page)).toBeFocused();

      await page.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: "Ajustes" }).click();
      await expect(page.getByRole("heading", { name: "Ajustes", level: 1 })).toBeVisible();
      await expect(page.getByRole("button", { name: "Cómo actualizar" })).toBeVisible();
      await expectNoSeriousViolations(page, `ajustes (${colorScheme})`);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
    });
  }

  test("escritorio: con el menú contraído, el panel sale a su lado", async ({ page }, info) => {
    test.skip(isMobile(info), "En móvil no hay menú contraído");
    await simulate(page, () => status());
    await page.goto("/cuenta");
    const nav = page.getByRole("navigation", { name: "Principal" });
    await nav.getByRole("button", { name: "Menú lateral" }).click();
    await bell(page).click();
    await expect
      .poll(async () => {
        const menu = (await nav.boundingBox())!;
        return Math.round((await panel(page).boundingBox())!.x - (menu.x + menu.width));
      })
      .toBe(8);
    await page.keyboard.press("Escape");
    await expect(panel(page)).toHaveCount(0);
    await expect(bell(page)).toBeFocused();
  });

  test("tras actualizar a mano, al cerrar la guía ofrece recargar", async ({ page }) => {
    let current = status();
    await page.clock.install();
    await simulate(page, () => current);
    await page.goto("/admin/ajustes");
    await page.getByRole("button", { name: "Cómo actualizar" }).click();
    const howTo = page.getByRole("dialog", { name: `Actualizar a Discodrilo ${NEW}` });
    await expect(howTo).toBeVisible();

    // Al volver a la ventana se pide de nuevo, pasado el minuto en que vale lo que había.
    current = status({ current_version: NEW, update_available: false });
    await page.clock.fastForward("02:00");
    const answer = page.waitForResponse("**/api/v1/admin/updates");
    await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
    await answer;
    await howTo.getByRole("button", { name: "Entendido" }).click();
    const toast = page.getByTestId("toasts-polite");
    await expect(toast).toContainText(`Discodrilo se actualizó a la versión ${NEW}.`);
    await Promise.all([
      page.waitForEvent("load"),
      toast.getByRole("button", { name: "Recargar" }).click(),
    ]);
    await expect(page.getByText("Tienes la última versión.")).toBeVisible();
  });
});

test.describe("sin ser admin", () => {
  test.use({ storageState: authFile("editora") });

  test("no hay Notificaciones ni Ajustes, ni se entra por la dirección", async ({ page }) => {
    await page.goto("/admin/ajustes");
    const nav = page.getByRole("navigation", { name: "Principal" });
    await expect(nav).toBeVisible();
    await expect(bell(page)).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "Ajustes" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Ajustes" })).toHaveCount(0);
  });
});
