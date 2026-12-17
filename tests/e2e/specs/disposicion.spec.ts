// Disposición (precisiones de 2026-12-13, bloque 9, al ADR 0027 §56–62):
// «Usuarios» en móvil como lista sin scroll horizontal, panel de subidas abajo a
// la derecha del contenido sin tapar el menú lateral ni la última fila, mismo
// contenedor en todas las páginas, Inicio sin carpetas y ficha de usuario.

import { expect, request, test, type Browser, type Locator, type Page, type TestInfo } from "@playwright/test";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { API, apiAs, explorerUrl, isMobile, row, shareId } from "../support/api";
import { expectNoSeriousViolations } from "../support/axe";
import { BASE_URL, SHARES, SHARES_DIR, authFile } from "../support/entorno";

/** Las cajas de dos elementos se cruzan. */
async function overlaps(a: Locator, b: Locator): Promise<boolean> {
  const [x, y] = [(await a.boundingBox())!, (await b.boundingBox())!];
  return x.x < y.x + y.width && y.x < x.x + x.width && x.y < y.y + y.height && y.y < x.y + x.height;
}

function horizontalOverflow(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

/**
 * Carpeta propia dentro de `Documentos/Proyectos`, no en la raíz de Documentos
 * (otras pruebas buscan sus filas allí y la lista móvil es virtual).
 */
function nestedFolder(info: TestInfo, base: string, files: Record<string, string>) {
  const folder = `Proyectos/${base}-${isMobile(info) ? "movil" : info.project.name}-${info.retry}`;
  const dir = join(SHARES_DIR, SHARES.documentos, folder);
  mkdirSync(dir, { recursive: true });
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
  return folder;
}

/** Usuario sin ningún permiso (uno por proyecto) y una página con su sesión. */
async function userWithoutAccess(browser: Browser, info: TestInfo) {
  const username = `sinacceso-${isMobile(info) ? "movil" : "escritorio"}-${info.retry}`;
  const password = "sin-acceso-e2e-clave";
  const { api, csrf } = await apiAs("admin");
  const created = await api.post(`${API}/admin/users`, {
    headers: { "X-CSRF-Token": csrf },
    data: { username, password, role: "user", permissions: [] },
  });
  expect(created.status()).toBe(201);
  const { id } = (await created.json()) as { id: string };
  await api.dispose();
  const session = await request.newContext({ baseURL: BASE_URL });
  const login = await session.post(`${API}/auth/login`, {
    headers: { "X-CSRF-Token": "1" },
    data: { username, password },
  });
  expect(login.ok()).toBe(true);
  const storageState = await session.storageState();
  await session.dispose();
  return { id, username, storageState };
}

test.describe("Usuarios", () => {
  test.use({ storageState: authFile("admin") });

  test("móvil: lista apilada, sin scroll horizontal y «Borrar» visible (§57)", async ({ page }, info) => {
    test.skip(!isMobile(info), "Solo en el proyecto «móvil»");
    await page.goto("/admin/usuarios");
    const list = page.getByRole("list", { name: "Usuarios" });
    await expect(list).toBeVisible();
    await expect(page.getByRole("table")).toHaveCount(0);
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    for (const username of ["admin", "editora", "lector"]) {
      const item = list.getByRole("listitem").filter({ has: page.getByRole("link", { name: username, exact: true }) });
      const remove = item.getByRole("button", { name: `Borrar el usuario ${username}` });
      await expect(remove).toBeInViewport({ ratio: 1 });
      expect((await remove.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    for (const scheme of ["light", "dark"] as const) {
      // Sin transiciones: el cambio de tema no se analiza a medias.
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      await expectNoSeriousViolations(page, `usuarios en móvil (${scheme})`);
    }
  });

  test("escritorio: sigue siendo una tabla", async ({ page }, info) => {
    test.skip(isMobile(info), "Solo en el proyecto «escritorio»");
    await page.goto("/admin/usuarios");
    await expect(page.getByRole("table")).toBeVisible();
    await expect(page.getByRole("list", { name: "Usuarios" })).toHaveCount(0);
  });
});

test.describe("panel de subidas en escritorio (§58)", () => {
  test.use({ storageState: authFile("editora") });

  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 1920, height: 1080 },
  ]) {
    test(`a ${viewport.width}×${viewport.height}: no tapa el menú lateral y la última fila se alcanza`, async ({
      page,
    }, info) => {
      test.skip(isMobile(info), "Solo en el proyecto «escritorio»");
      await page.setViewportSize(viewport);
      const files = Object.fromEntries(
        Array.from({ length: 40 }, (_, i) => [`fila-${String(i).padStart(2, "0")}.txt`, "x\n"]),
      );
      const folder = nestedFolder(info, `panel-${viewport.width}`, files);
      await page.goto(explorerUrl(await shareId(), folder));
      await expect(row(page, "fila-00.txt")).toBeVisible();

      await page.getByTestId("subir-archivos").setInputFiles(
        ["zz-1.txt", "zz-2.txt", "zz-3.txt"].map((name) => ({
          name,
          mimeType: "text/plain",
          buffer: Buffer.from("hola\n"),
        })),
      );
      const panel = page.getByRole("region", { name: "Subidas" });
      await expect(panel.getByText("3 de 3 completadas", { exact: true })).toBeVisible();
      // El listado ya incluye lo subido (filas virtuales: se comprueba el recuento).
      await expect(page.getByText("43 elementos")).toBeVisible();
      const sidebar = page.getByRole("navigation", { name: "Principal" });

      for (const state of ["desplegado", "minimizado"] as const) {
        if (state === "minimizado") {
          await panel.getByRole("button", { name: "Minimizar el panel de subidas" }).click();
        }
        // Abajo a la derecha del contenido, sin cruzarse con el menú lateral.
        expect(await overlaps(panel, sidebar), `panel ${state} y menú lateral`).toBe(false);
        const panelBox = (await panel.boundingBox())!;
        expect(viewport.width - (panelBox.x + panelBox.width)).toBeLessThanOrEqual(24);

        // Al final de la lista, la última fila queda por encima del panel y se puede pulsar.
        await page.getByRole("grid").evaluate((grid) => {
          const box = grid.parentElement!;
          box.scrollTop = box.scrollHeight;
        });
        const last = row(page, "zz-3.txt");
        await expect(last).toBeInViewport({ ratio: 1 });
        const lastBox = (await last.boundingBox())!;
        expect(lastBox.y + lastBox.height, `última fila con el panel ${state}`).toBeLessThanOrEqual(
          (await panel.boundingBox())!.y,
        );
        await last.click();
        await expect(last).toHaveAttribute("aria-selected", "true");
        await page.keyboard.press("Escape");
      }
      // Sin scroll de página: el hueco se reserva dentro de la caja de la lista.
      expect(
        await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight),
      ).toBeLessThanOrEqual(0);
    });
  }
});

test.describe("contenedor común (§59)", () => {
  test.use({ storageState: authFile("admin") });

  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 1920, height: 1080 },
  ]) {
    test(`a ${viewport.width}×${viewport.height}: todas las páginas usan el ancho y la alineación del explorador`, async ({
      page,
    }, info) => {
      test.skip(isMobile(info), "Solo en el proyecto «escritorio»");
      await page.setViewportSize(viewport);
      const container = page.locator("#contenido > div");
      const pages: [string, Locator][] = [
        ["/", page.getByRole("heading", { name: "Hola, admin", level: 1 })],
        [explorerUrl(await shareId()), row(page, "notas.txt")],
        ["/papelera", page.getByRole("heading", { name: "Papelera", level: 1 })],
        ["/cuenta", page.getByRole("heading", { name: "Mi cuenta", level: 1 })],
        ["/admin/usuarios", page.getByRole("heading", { name: "Usuarios", level: 1 })],
        ["/no-existe", page.getByRole("heading", { name: "Página no encontrada", level: 1 })],
      ];
      let reference: { x: number; width: number } | null = null;
      for (const [url, ready] of pages) {
        await page.goto(url);
        await expect(ready).toBeVisible();
        const box = (await container.boundingBox())!;
        const current = { x: Math.round(box.x), width: Math.round(box.width) };
        reference ??= current;
        expect(current, url).toEqual(reference);
        // El título empieza en el borde izquierdo del contenedor.
        const title = (await page.getByRole("heading", { level: 1 }).first().boundingBox())!;
        // (salvo en el Inicio, dentro de su franja, y en el 404, centrado).
        if (url !== "/" && url !== "/no-existe") expect(Math.round(title.x), url).toBe(current.x);
      }
    });
  }
});

test.describe("columnas del explorador (§70)", () => {
  test.use({ storageState: authFile("editora") });

  test("a 1280×720: Nombre gana sitio y Tipo, Tamaño y Modificado caben sin cortarse", async ({ page }, info) => {
    test.skip(isMobile(info), "Solo en el proyecto «escritorio»");
    const folder = nestedFolder(info, "columnas", { "copia.7z": "x".repeat(1_023_900) });
    // La fecha más larga del formato: mes de cuatro letras («sept») y hora de dos cifras.
    // (El navegador de las pruebas está en UTC.)
    const date = new Date(Date.UTC(2026, 8, 30, 23, 59));
    utimesSync(join(SHARES_DIR, SHARES.documentos, folder, "copia.7z"), date, date);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(explorerUrl(await shareId(), folder));
    const file = row(page, "copia.7z");
    await expect(file).toContainText("Archivo comprimido");
    await expect(file).toContainText("30 sept 2026");

    const cut = (cell: Locator) => cell.evaluate((el) => el.scrollWidth > el.clientWidth);
    const cells = file.getByRole("gridcell");
    for (const index of [2, 3, 4]) expect(await cut(cells.nth(index)), `celda ${index}`).toBe(false);
    for (const name of ["Tipo", "Tamaño", "Modificado"]) {
      expect(await cut(page.getByRole("columnheader", { name })), name).toBe(false);
    }
    const rem = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
    const nameWidth = (await cells.nth(1).boundingBox())!.width;
    expect(nameWidth).toBeGreaterThanOrEqual(24 * rem);
  });
});

test.describe("sin carpetas asignadas", () => {
  test("Inicio: «Hola» como título, sin franja ni ilustración de subir (§60)", async ({ browser }, info) => {
    const user = await userWithoutAccess(browser, info);
    const context = await browser.newContext({
      ...info.project.use,
      baseURL: BASE_URL,
      storageState: user.storageState,
    });
    const page = await context.newPage();
    await page.goto("/");
    await expect(page.getByRole("heading", { name: `Hola, ${user.username}`, level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Todavía no tienes acceso a ninguna carpeta" })).toBeVisible();
    await expect(page.getByRole("region", { name: /^Hola, / })).toHaveCount(0);
    await expect(page.locator("svg .stroke-accent")).toHaveCount(0);
    for (const scheme of ["light", "dark"] as const) {
      // Sin transiciones: el cambio de tema no se analiza a medias.
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      await expectNoSeriousViolations(page, `Inicio sin carpetas (${scheme})`);
    }
    await context.close();

    // Ficha de ese usuario normal: sin el aviso del último administrador (§61).
    const admin = await browser.newContext({
      ...info.project.use,
      baseURL: BASE_URL,
      storageState: authFile("admin"),
    });
    const adminPage = await admin.newPage();
    await adminPage.goto(`/admin/usuarios/${encodeURIComponent(user.id)}`);
    await expect(adminPage.getByRole("heading", { name: user.username, level: 1 })).toBeVisible();
    await expect(adminPage.getByLabel("Rol")).toBeVisible();
    await expect(adminPage.getByText("No se puede degradar al último administrador.")).toHaveCount(0);
    await admin.close();
  });
});
