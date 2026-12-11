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

  test("carpeta vacía: dice cómo añadir archivos", async ({ page }, info) => {
    await page.goto(explorerUrl(await shareId(), emptyFolder(info, "vacia")));
    await expect(page.getByRole("heading", { name: "Esta carpeta está vacía" })).toBeVisible();
    await expect(
      page.getByText(
        isMobile(info)
          ? "Usa «Subir» para añadir archivos o crear una carpeta."
          : "Arrastra archivos aquí o usa «Subir».",
      ),
    ).toBeVisible();
  });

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
    await expect(page.getByText(/Arrastra archivos|Usa «Subir»/)).toHaveCount(0);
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
