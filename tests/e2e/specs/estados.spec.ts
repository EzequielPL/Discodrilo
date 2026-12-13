// Estados vacíos y errores del explorador con la maquetación común (§7):
// carpeta vacía según permiso, carpeta inexistente (404) con salida a la raíz
// del share, y axe en ambos temas.

import { expect, test, type TestInfo } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { explorerUrl, isMobile, row, shareId, testFolder } from "../support/api";
import { expectNoSeriousViolations } from "../support/axe";
import { SHARES, authFile } from "../support/entorno";

/**
 * Carpeta vacía dentro de una sola carpeta de pruebas por proyecto: más
 * carpetas en la raíz de Documentos empujarían `notas.txt` fuera de la parte
 * visible de la lista virtualizada en móvil (otras pruebas la buscan).
 */
function emptyFolder(info: TestInfo, name: string): string {
  const base = testFolder(info, "estados");
  mkdirSync(join(base.dir, name), { recursive: true });
  return `${base.name}/${name}`;
}

test.describe("con `editar`", () => {
  test.use({ storageState: authFile("editora") });

  test("carpeta vacía: dice cómo añadir archivos y ofrece «Crear carpeta»", async ({ page }, info) => {
    await page.goto(explorerUrl(await shareId(), emptyFolder(info, "vacia")));
    await expect(page.getByRole("heading", { name: "Esta carpeta está vacía" })).toBeVisible();
    const zone = page.getByTestId("carpeta-vacia");
    await expect(
      isMobile(info)
        ? zone.getByText("Usa «Subir» para añadir archivos")
        : zone.getByText("Suelta archivos aquí para"),
    ).toBeVisible();
    await zone.getByRole("button", { name: "Crear carpeta" }).click();
    await expect(page.getByRole("dialog", { name: "Nueva carpeta" })).toBeVisible();
  });

  // ADR 0027 §44: en escritorio, la carpeta vacía es una zona de soltar que
  // llega al pie de la ventana, sin scroll de página.
  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 1920, height: 1080 },
  ]) {
    test(`carpeta vacía de escritorio a ${viewport.width}×${viewport.height}: rellena el alto y «Subir ▾» abre el menú`, async ({
      page,
    }, info) => {
      test.skip(isMobile(info), "Solo en el proyecto «escritorio»");
      await page.setViewportSize(viewport);
      await page.goto(
        explorerUrl(await shareId(), emptyFolder(info, `vacia-alto-${viewport.width}`)),
      );
      const zone = page.getByTestId("carpeta-vacia");
      await expect(zone).toBeVisible();
      const box = (await zone.boundingBox())!;
      // Llega cerca del borde inferior (solo el margen `p-6` del contenido: 1,5rem, 27–30 px con la escala de escritorio)…
      expect(viewport.height - (box.y + box.height)).toBeGreaterThanOrEqual(16);
      expect(viewport.height - (box.y + box.height)).toBeLessThanOrEqual(32);
      expect(box.height).toBeGreaterThan(viewport.height / 2 - 40);
      // … sin scroll de página.
      expect(
        await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight),
      ).toBeLessThanOrEqual(0);
      const style = await zone.evaluate((el) => getComputedStyle(el).borderStyle);
      expect(style).toBe("dashed");

      // «Subir ▾» abre el mismo menú que la barra (en escritorio, sin «Nueva
      // carpeta», que es un botón aparte, §62).
      await zone.getByRole("button", { name: "Subir archivos o carpetas" }).click();
      await expect(page.getByRole("menu", { name: "Subir" }).getByRole("menuitem")).toHaveText([
        "Archivos",
        "Carpeta",
      ]);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("menu")).toHaveCount(0);
    });
  }

  test("404: la carpeta no existe, con salida a la raíz del share y a Inicio", async ({ page }) => {
    await page.goto(explorerUrl(await shareId(), "no-existe/tampoco"));
    const alert = page.getByRole("alert");
    await expect(alert.getByRole("heading", { name: "Esta carpeta no existe" })).toBeVisible();
    await expect(alert.getByText("Puede que se haya movido, renombrado o eliminado.")).toBeVisible();
    await expect(alert.getByRole("link", { name: "Ir a Inicio" })).toBeVisible();
    await alert.getByRole("link", { name: `Ir a «${SHARES.documentos}»` }).click();
    await expect(row(page, "notas.txt")).toBeVisible();
    await expect(page.getByRole("heading", { name: SHARES.documentos, level: 1 })).toBeVisible();
  });
});

test.describe("con `ver`", () => {
  test.use({ storageState: authFile("lector") });

  test("carpeta vacía: texto neutro, sin invitar a subir", async ({ page }, info) => {
    await page.goto(explorerUrl(await shareId(), emptyFolder(info, "vacia-lector")));
    await expect(page.getByRole("heading", { name: "Esta carpeta está vacía" })).toBeVisible();
    await expect(page.getByText("Aquí todavía no hay archivos ni carpetas.")).toBeVisible();
    await expect(page.getByText(/Suelta archivos|Usa «Subir»/)).toHaveCount(0);
    await expect(page.getByTestId("carpeta-vacia")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Crear carpeta" })).toHaveCount(0);
  });
});

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`axe (${colorScheme === "light" ? "claro" : "oscuro"})`, () => {
    test.use({ colorScheme, reducedMotion: "reduce", storageState: authFile("editora") });

    test("carpeta vacía, 404 y búsqueda sin resultados", async ({ page }, info) => {
      await page.goto(explorerUrl(await shareId(), emptyFolder(info, `vacia-axe-${colorScheme}`)));
      await expect(page.getByRole("heading", { name: "Esta carpeta está vacía" })).toBeVisible();
      await expectNoSeriousViolations(page, "carpeta vacía");

      await page.getByRole("searchbox", { name: /Buscar en/ }).fill("zzz-sin-nada");
      await expect(page.getByRole("heading", { name: /No hay resultados para/ })).toBeVisible();
      await expectNoSeriousViolations(page, "búsqueda sin resultados");

      await page.goto(explorerUrl(await shareId(), "no-existe"));
      await expect(page.getByRole("heading", { name: "Esta carpeta no existe" })).toBeVisible();
      await expectNoSeriousViolations(page, "carpeta inexistente");
    });
  });
}
