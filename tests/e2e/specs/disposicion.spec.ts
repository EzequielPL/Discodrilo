// Disposición (precisiones de 2026-12-13, bloque 9, al ADR 0027 §56–62):
// «Usuarios» en móvil como lista sin scroll horizontal, panel de subidas abajo a
// la derecha sin tapar el menú lateral ni mover el contenido (§91), mismo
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

  test("móvil: lista apilada, sin scroll horizontal y con las acciones en su menú (§57, §117)", async ({ page }, info) => {
    test.skip(!isMobile(info), "Solo en el proyecto «móvil»");
    await page.goto("/admin/usuarios");
    const list = page.getByRole("list", { name: "Usuarios" });
    await expect(list).toBeVisible();
    await expect(page.getByRole("table")).toHaveCount(0);
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    for (const username of ["admin", "editora", "lector"]) {
      const item = list.getByRole("listitem").filter({ has: page.getByRole("link", { name: username, exact: true }) });
      const actions = item.getByRole("button", { name: `Acciones de ${username}` });
      await expect(actions).toBeInViewport({ ratio: 1 });
      const box = (await actions.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    }
    await list.getByRole("button", { name: "Acciones de lector" }).tap();
    const menu = page.getByRole("menu", { name: "Acciones de lector" });
    await expect(menu.getByRole("menuitem")).toHaveText(["Cambiar datos y permisos", "Eliminar usuario"]);
    await expect(menu.getByRole("menuitem").last()).toBeInViewport({ ratio: 1 });
    await expectNoSeriousViolations(page, "menú de un usuario");
    await menu.getByRole("menuitem", { name: "Eliminar usuario" }).tap();
    const dialog = page.getByRole("dialog", { name: "Eliminar usuario" });
    await expect(dialog).toContainText("¿Eliminar a «lector»?");
    await dialog.getByRole("button", { name: "Cancelar" }).tap();
    await expect(dialog).toBeHidden();
    for (const scheme of ["light", "dark"] as const) {
      // Sin transiciones: el cambio de tema no se analiza a medias.
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      await expectNoSeriousViolations(page, `usuarios en móvil (${scheme})`);
    }
  });

  test("al único administrador no se le puede eliminar, y dice por qué (§119)", async ({ page }) => {
    // Otras pruebas crean administradores a la vez: aquí solo cuenta «admin».
    await page.route("**/api/v1/admin/users", async (route) => {
      const response = await route.fetch();
      const { users } = (await response.json()) as { users: { username: string; role: string }[] };
      const only = users.filter((user) => user.username === "admin" || user.role !== "admin");
      await route.fulfill({ response, json: { users: only } });
    });
    await page.goto("/admin/usuarios");
    await page.getByRole("button", { name: "Acciones de admin", exact: true }).click();
    const menu = page.getByRole("menu", { name: "Acciones de admin", exact: true });
    const remove = menu.getByRole("menuitem", { name: /^Eliminar usuario\s*Es el único administrador\.$/ });
    await expect(remove).toHaveAttribute("aria-disabled", "true");
    await expect(remove).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("End");
    await expect(remove).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      await expectNoSeriousViolations(page, `borrar desactivado (${scheme})`);
    }
  });

  test("escritorio: sigue siendo una tabla", async ({ page }, info) => {
    test.skip(isMobile(info), "Solo en el proyecto «escritorio»");
    await page.goto("/admin/usuarios");
    await expect(page.getByRole("table")).toBeVisible();
    await expect(page.getByRole("list", { name: "Usuarios" })).toHaveCount(0);
  });
});

/** Posición de todo lo que el panel de subidas podría empujar: filas a la vista, cajas y scroll. */
function layout(page: Page) {
  return page.evaluate(() => {
    const rect = (el: Element) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return [x, y, width, height].map(Math.round).join(" ");
    };
    const grid = document.querySelector('[role="grid"]')!;
    const inView = (el: Element) => el.getBoundingClientRect().bottom > 0;
    const scrollers: number[] = [];
    for (let el: Element | null = grid; el; el = el.parentElement) {
      scrollers.push(Math.round(el.scrollTop), el.scrollHeight);
    }
    return {
      main: rect(document.getElementById("contenido")!),
      box: rect(grid.parentElement!),
      rows: [...grid.querySelectorAll('[role="row"]')].filter(inView).map((el) => `${el.textContent} ${rect(el)}`),
      scrollers,
    };
  });
}

test.describe("panel de subidas (§58, §91)", () => {
  test.use({ storageState: authFile("editora") });

  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 1920, height: 1080 },
    null,
  ]) {
    const size = viewport ? `${viewport.width}×${viewport.height}` : "móvil";
    test(`${size}: flota sin mover el contenido al aparecer, ocultarse, cerrarse y volver`, async ({
      page,
    }, info) => {
      test.skip(isMobile(info) !== (viewport === null), "Cada tamaño, en su proyecto");
      if (viewport) await page.setViewportSize(viewport);
      // Los PATCH quedan retenidos: las subidas siguen en curso y el listado no cambia.
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      await page.route("**/api/v1/uploads/**", async (route) => {
        if (route.request().method() === "PATCH") await gate;
        await route.continue();
      });
      const files = Object.fromEntries(
        Array.from({ length: 40 }, (_, i) => [`fila-${String(i).padStart(2, "0")}.txt`, "x\n"]),
      );
      const folder = nestedFolder(info, `panel-${viewport?.width ?? "movil"}`, files);
      await page.goto(explorerUrl(await shareId(), folder));
      await expect(row(page, "fila-00.txt")).toBeVisible();
      // Al final de la lista, donde un hueco reservado movería las filas.
      await page.getByRole("grid").evaluate((grid) => {
        for (let el: Element | null = grid; el; el = el.parentElement) el.scrollTop = el.scrollHeight;
      });
      const last = row(page, "fila-39.txt");
      await expect(last).toBeInViewport({ ratio: 1 });
      const before = await layout(page);

      const upload = (names: string[]) =>
        page.getByTestId("subir-archivos").setInputFiles(
          names.map((name) => ({ name, mimeType: "text/plain", buffer: Buffer.from("hola\n") })),
        );
      const panel = page.getByRole("region", { name: "Subidas" });
      const button = (name: string) => panel.getByRole("button", { name: `${name} el panel de subidas` });
      const sidebar = page.getByRole("navigation", { name: "Principal" });
      // En móvil, lo que flota al pie va encima de la barra de secciones (§114).
      const navSpace = viewport ? 0 : (await sidebar.boundingBox())!.height;

      await upload(["zz-1.txt", "zz-2.txt", "zz-3.txt"]);
      await expect(panel.getByText("zz-3.txt")).toBeVisible();
      expect(await layout(page), "al aparecer").toEqual(before);
      for (const [name, state] of [
        ["Ocultar", "oculto"],
        ["Mostrar", "desplegado"],
      ] as const) {
        await button(name).click();
        await expect(button(name)).toHaveCount(0);
        expect(await layout(page), state).toEqual(before);
        // Abajo, y desde `sm` a la derecha, sin cruzarse con el menú lateral.
        expect(await overlaps(panel, sidebar), `panel ${state} y menú lateral`).toBe(false);
        const box = (await panel.boundingBox())!;
        const { width, height } = page.viewportSize()!;
        expect(width - (box.x + box.width)).toBeLessThanOrEqual(24);
        expect(height - (box.y + box.height)).toBeLessThanOrEqual(24 + navSpace);
        if (!viewport) {
          // El botón flotante queda encima, no detrás (se eleva con una transición).
          const fab = page.getByRole("button", { name: "Subir" });
          await expect.poll(() => overlaps(panel, fab), `panel ${state} y «Subir»`).toBe(false);
        }
      }

      // Cerrado deja ver y pulsar la última fila; las subidas siguen.
      await button("Cerrar").click();
      await expect(panel).toHaveCount(0);
      expect(await layout(page), "cerrado").toEqual(before);
      await expect(sidebar.getByRole("link", { name: /Transferencias.*3 activas/ })).toBeVisible();
      if (!viewport) await expect(page.getByRole("button", { name: "Subir" })).toBeInViewport({ ratio: 1 });
      else {
        await last.click();
        await expect(last).toHaveAttribute("aria-selected", "true");
        await page.keyboard.press("Escape");
      }

      // Al añadir otra, vuelve sin mover nada.
      await upload(["zz-4.txt"]);
      await expect(panel.getByText("zz-4.txt")).toBeVisible();
      expect(await layout(page), "al volver").toEqual(before);

      // Oculto, al terminar enseña un ✓ y se va solo (§95).
      await button("Ocultar").click();
      if (!viewport) {
        // La barra de selección va sobre la de secciones y el cocodrilo, encima.
        await last.getByRole("checkbox").click();
        const bar = page.getByRole("region", { name: "Selección" });
        const box = (await bar.boundingBox())!;
        expect(Math.round(box.y + box.height)).toBe(page.viewportSize()!.height - navSpace);
        await expect.poll(() => overlaps(button("Mostrar"), bar), "cocodrilo y selección").toBe(false);
        await bar.getByRole("button", { name: "Quitar selección" }).click();
      }
      release();
      await expect(panel.locator('[data-state="done"]')).toBeVisible();
      await expect(button("Mostrar")).toHaveAttribute("title", "4 de 4 completadas");
      await expect(panel).toHaveCount(0);
      await expect(page.getByText("44 elementos")).toBeVisible();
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
        ["/", page.getByRole("heading", { name: "Inicio", level: 1 })],
        [explorerUrl(await shareId()), row(page, "notas.txt")],
        ["/transferencias", page.getByRole("heading", { name: "Transferencias", level: 1 })],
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

  for (const vista of ["Cuadrícula", "Lista"]) {
    test(`a 768 px, en ${vista}, se oculta Tipo y la tabla cabe entera (§107)`, async ({ page }, info) => {
      test.skip(isMobile(info), "Solo en el proyecto «escritorio»");
      const long = `${"nombre muy largo ".repeat(8).trim()}.txt`;
      const files = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`${10 + i} ${long}`, "x"]));
      const folder = nestedFolder(info, `estrecha-${vista}`, files);
      mkdirSync(join(SHARES_DIR, SHARES.documentos, folder, "carpeta"), { recursive: true });
      await page.setViewportSize({ width: 768, height: 1024 });
      await page.goto(explorerUrl(await shareId(), folder));
      await page.getByRole("radiogroup", { name: "Vista" }).getByTitle(vista).click();
      const name = page.getByText(`10 ${long}`, { exact: true });
      await expect(name).toHaveAttribute("title", `10 ${long}`);
      const table = page.getByRole("grid", { name: /^Archivos/ });
      await expect(table.getByRole("columnheader")).toHaveCount(4);
      await expect(table.getByRole("columnheader", { name: "Tipo" })).toBeHidden();
      await expect(table.getByRole("columnheader", { name: "Modificado" })).toBeInViewport({ ratio: 1 });
      // Ni la caja que se desplaza ni la página se mueven a lo ancho.
      const over = await table.evaluate((grid) => {
        let box: HTMLElement | null = grid as HTMLElement;
        while (box && getComputedStyle(box).overflowY !== "auto") box = box.parentElement;
        return box ? box.scrollWidth - box.clientWidth : null;
      });
      expect(over).toBe(0);
      expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    });
  }
});

/** Cuánto recorta algún contenedor el contorno de foco de lo que tiene el foco, en px. */
function cutOutline(page: Page) {
  return page.evaluate(() => {
    const target = document.activeElement as HTMLElement;
    const style = getComputedStyle(target);
    if (style.outlineStyle === "none") return Infinity;
    const extra = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
    const own = target.getBoundingClientRect();
    let cut = 0;
    for (let box = target.parentElement; box && box !== document.body; box = box.parentElement) {
      if (getComputedStyle(box).overflowX === "visible") continue;
      const left = box.getBoundingClientRect().left + box.clientLeft;
      cut = Math.max(cut, left - (own.left - extra), own.right + extra - (left + box.clientWidth));
    }
    return cut;
  });
}

test("el contorno de foco se ve entero en el menú lateral y en las filas (§133)", async ({ browser }, info) => {
  test.skip(isMobile(info), "Solo en el proyecto «escritorio»");
  const context = await browser.newContext({ ...info.project.use, baseURL: BASE_URL, storageState: authFile("editora") });
  const page = await context.newPage();
  const folder = nestedFolder(info, "foco", { "a.txt": "a", "b.txt": "b" });
  await page.goto(explorerUrl(await shareId(), folder));
  await expect(row(page, "a.txt")).toBeVisible();
  const share = page.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: SHARES.fotos });
  // Tras una tecla, `focus()` cuenta como foco del teclado.
  await page.keyboard.press("Tab");
  for (const target of [share, row(page, "a.txt"), row(page, "b.txt")]) {
    await target.focus();
    expect(await cutOutline(page)).toBeLessThanOrEqual(0.5);
  }
  await context.close();
});

test.describe("sin carpetas asignadas", () => {
  test("Inicio: título de página y estado vacío, sin ilustración de subir (§60, §75)", async ({ browser }, info) => {
    const user = await userWithoutAccess(browser, info);
    const context = await browser.newContext({
      ...info.project.use,
      baseURL: BASE_URL,
      storageState: user.storageState,
    });
    const page = await context.newPage();
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Inicio", level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Todavía no tienes acceso a ninguna carpeta" })).toBeVisible();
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
