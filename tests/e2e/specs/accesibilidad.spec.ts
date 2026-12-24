// axe en las pantallas principales, en tema claro y oscuro (ADR 0027 §10):
// sin infracciones `serious` ni `critical`.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type TestInfo, expect, test } from "@playwright/test";
import { API, apiAs, explorerUrl, openSearch, row, shareId, testFolder } from "../support/api";
import { expectNoSeriousViolations } from "../support/axe";
import { USERS, authFile } from "../support/entorno";

/**
 * Carpeta con `notas.txt` dentro de una sola carpeta de pruebas por proyecto:
 * en la raíz de Documentos otras pruebas crean carpetas y, en móvil, `notas.txt`
 * quedaba fuera de la parte visible de la lista virtualizada (fallo en la CI).
 */
function notesFolder(info: TestInfo, name: string): string {
  const base = testFolder(info, "a11y");
  const dir = join(base.dir, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "notas.txt"), "notas\n");
  return `${base.path}/${name}`;
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`accesibilidad (${colorScheme === "light" ? "claro" : "oscuro"})`, () => {
    test.use({ colorScheme, reducedMotion: "reduce" });

    test.describe("sin sesión", () => {
      test.use({ storageState: { cookies: [], origins: [] } });

      test("login", async ({ page }) => {
        await page.goto("/login");
        await expect(page.getByRole("heading", { name: "Bienvenido a Discodrilo", level: 1 })).toBeVisible();
        await expectNoSeriousViolations(page, "login");
        await page.getByRole("button", { name: "Entrar" }).click();
        await expect(page.getByText("Escribe tu nombre de usuario.")).toBeVisible();
        await expectNoSeriousViolations(page, "login con errores");
      });
    });

    test.describe("admin", () => {
      test.use({ storageState: authFile("admin") });

      test("inicio, explorador, visor, panel de subidas y transferencias", async ({ page }, info) => {
        await page.goto("/");
        await expect(page.getByRole("heading", { name: "Carpetas compartidas", level: 1 })).toBeVisible();
        await expectNoSeriousViolations(page, "inicio");

        await page.goto(explorerUrl(await shareId(), notesFolder(info, `explorador-${colorScheme}`)));
        await expect(row(page, "notas.txt")).toBeVisible();
        await expectNoSeriousViolations(page, "explorador");

        await (await openSearch(page)).fill("notas");
        await expect(page.getByRole("list", { name: "Resultados" })).toBeVisible();
        await expectNoSeriousViolations(page, "búsqueda");

        await page.goto(`${explorerUrl(await shareId(), "Visor")}?ver=d-notas.txt`);
        await expect(page.getByLabel("Contenido del archivo")).toBeVisible();
        await expectNoSeriousViolations(page, "visor (texto)");
        await page.goto(`${explorerUrl(await shareId(), "Visor")}?ver=e-datos.bin`);
        await expect(page.getByText("No se puede previsualizar")).toBeVisible();
        await expectNoSeriousViolations(page, "visor (no previsualizable)");

        await page.goto(explorerUrl(await shareId(), notesFolder(info, `panel-${colorScheme}`)));
        await page.getByTestId("subir-archivos").setInputFiles({
          name: "subida.txt",
          mimeType: "text/plain",
          buffer: Buffer.from("hola\n"),
        });
        const panel = page.getByRole("region", { name: "Subidas" });
        await expect(panel.getByText("Completado", { exact: true })).toBeVisible();
        await expectNoSeriousViolations(page, "panel de subidas");

        await page.goto("/transferencias");
        await expect(page.getByRole("list", { name: "Historial de subidas" })).toBeVisible();
        await expectNoSeriousViolations(page, "transferencias");
      });

      test("papelera, mi cuenta, usuarios, usuario y 404", async ({ page }, info) => {
        // Con algo dentro: vacía no hay filtro ni lista.
        const session = await apiAs("admin");
        const folder = notesFolder(info, `papelera-${colorScheme}`);
        const moved = await session.api.post(`${API}/shares/${await shareId()}/trash`, {
          headers: { "X-CSRF-Token": session.csrf },
          data: { paths: [`${folder}/notas.txt`] },
        });
        expect(moved.ok()).toBe(true);
        await session.api.dispose();
        await page.goto("/papelera");
        await expect(page.getByRole("heading", { name: "Papelera", level: 1 })).toBeVisible();
        await expect(page.getByRole("radiogroup", { name: "Filtrar por carpeta" })).toBeVisible();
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

      test("diálogo de borrado", async ({ page }, info) => {
        await page.goto(explorerUrl(await shareId(), notesFolder(info, `borrado-${colorScheme}`)));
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

      test("menú contextual", async ({ page }, info) => {
        test.skip(info.project.name === "móvil", "Solo escritorio (ADR 0027 §80).");
        await page.goto(explorerUrl(await shareId(), notesFolder(info, `contextual-${colorScheme}`)));
        await row(page, "notas.txt").click({ button: "right" });
        await expect(page.getByRole("menu", { name: "Acciones de notas.txt" })).toBeVisible();
        await expectNoSeriousViolations(page, "menú contextual");
        await page.keyboard.press("Escape");
        await page.keyboard.press("Escape");
        await page.getByRole("columnheader", { name: "Tipo" }).click({ button: "right" });
        await expect(page.getByRole("menu", { name: /^Acciones de la carpeta/ })).toBeVisible();
        await expectNoSeriousViolations(page, "menú contextual de la carpeta");
        await page.keyboard.press("Escape");
      });
    });
  });
}
