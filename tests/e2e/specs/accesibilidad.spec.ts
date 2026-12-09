// axe en las pantallas principales, en tema claro y oscuro (ADR 0027 §10):
// sin infracciones `serious` ni `critical`.

import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { apiAs, explorerUrl, row, shareId } from "../support/api";
import { authFile } from "../support/entorno";

async function expectNoSeriousViolations(page: Page, screen: string) {
  // Sin animaciones a medias al analizar.
  await page.evaluate(() => document.fonts.ready);
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  const serious = results.violations
    .filter((violation) => violation.impact === "serious" || violation.impact === "critical")
    .map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      nodes: violation.nodes.map((node) => `${node.target.join(" ")} → ${node.failureSummary}`),
    }));
  expect(serious, `axe en ${screen}`).toEqual([]);
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`accesibilidad (${colorScheme === "light" ? "claro" : "oscuro"})`, () => {
    test.use({ colorScheme, reducedMotion: "reduce" });

    test.describe("sin sesión", () => {
      test.use({ storageState: { cookies: [], origins: [] } });

      test("login", async ({ page }) => {
        await page.goto("/login");
        await expect(page.getByRole("heading", { name: "Iniciar sesión" })).toBeVisible();
        await expectNoSeriousViolations(page, "login");
        await page.getByRole("button", { name: "Entrar" }).click();
        await expect(page.getByText("Escribe tu nombre de usuario.")).toBeVisible();
        await expectNoSeriousViolations(page, "login con errores");
      });
    });

    test.describe("admin", () => {
      test.use({ storageState: authFile("admin") });

      test("inicio, explorador, visor y panel de subidas", async ({ page }) => {
        await page.goto("/");
        await expect(page.getByRole("heading", { name: "Inicio", level: 1 })).toBeVisible();
        await expectNoSeriousViolations(page, "inicio");

        await page.goto(explorerUrl(await shareId()));
        await expect(row(page, "notas.txt")).toBeVisible();
        await expectNoSeriousViolations(page, "explorador");

        await page.getByRole("searchbox", { name: /Buscar en/ }).fill("notas");
        await expect(page.getByRole("list", { name: "Resultados" })).toBeVisible();
        await expectNoSeriousViolations(page, "búsqueda");

        await page.goto(`${explorerUrl(await shareId(), "Visor")}?ver=d-notas.txt`);
        await expect(page.getByLabel("Contenido del archivo")).toBeVisible();
        await expectNoSeriousViolations(page, "visor (texto)");
        await page.goto(`${explorerUrl(await shareId(), "Visor")}?ver=e-datos.bin`);
        await expect(page.getByText("No se puede previsualizar")).toBeVisible();
        await expectNoSeriousViolations(page, "visor (no previsualizable)");

        await page.goto("/cuenta");
        await page
          .getByRole("navigation", { name: "Principal" })
          .getByRole("button", { name: /Transferencias/ })
          .click();
        await expect(page.getByRole("region", { name: "Subidas" })).toBeVisible();
        await expectNoSeriousViolations(page, "panel de subidas");
      });

      test("papelera, mi cuenta, usuarios, usuario y 404", async ({ page }) => {
        await page.goto("/papelera");
        await expect(page.getByRole("heading", { name: "Papelera", level: 1 })).toBeVisible();
        await expect(page.getByLabel("Carpeta compartida")).toBeVisible();
        await expectNoSeriousViolations(page, "papelera");

        await page.goto("/cuenta");
        await expect(page.getByRole("heading", { name: "Mi cuenta", level: 1 })).toBeVisible();
        await expectNoSeriousViolations(page, "mi cuenta");

        await page.goto("/admin/usuarios");
        await expect(page.getByRole("heading", { name: "Usuarios", level: 1 })).toBeVisible();
        await expect(page.getByText("lector", { exact: true })).toBeVisible();
        await expectNoSeriousViolations(page, "usuarios");

        const { api } = await apiAs("admin");
        const users = (await (await api.get("/api/v1/admin/users")).json()) as {
          users: { id: string; username: string }[];
        };
        await api.dispose();
        const lector = users.users.find((user) => user.username === "lector")!;
        await page.goto(`/admin/usuarios/${lector.id}`);
        await expect(page.getByRole("list", { name: "Permisos por carpeta" })).toBeVisible();
        await expectNoSeriousViolations(page, "usuario");

        await page.goto("/no-existe");
        await expect(page.getByRole("heading", { name: "Página no encontrada" })).toBeVisible();
        await expectNoSeriousViolations(page, "404");
      });
    });

    test.describe("editora", () => {
      test.use({ storageState: authFile("editora") });

      test("diálogo de borrado", async ({ page }) => {
        await page.goto(explorerUrl(await shareId()));
        await expect(row(page, "notas.txt")).toBeVisible();
        if (await page.getByRole("button", { name: "Acciones de notas.txt" }).count()) {
          await page.getByRole("button", { name: "Acciones de notas.txt" }).click();
          await page.getByRole("menuitem", { name: "Eliminar" }).click();
        } else {
          await row(page, "notas.txt").click();
          await page.getByRole("toolbar", { name: "Acciones" }).getByRole("button", { name: "Eliminar" }).click();
        }
        const dialog = page.getByRole("dialog", { name: "Eliminar «notas.txt»" });
        await expect(dialog).toBeVisible();
        // Foco atrapado dentro del diálogo y devuelto al cerrar.
        await expect(dialog.getByRole("button", { name: "Cancelar" })).toBeFocused();
        await expectNoSeriousViolations(page, "diálogo de borrado");
        await page.keyboard.press("Escape");
        await expect(dialog).toBeHidden();
      });
    });
  });
}
