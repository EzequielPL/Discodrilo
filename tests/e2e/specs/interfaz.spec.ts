// Mejoras de interfaz del explorador (precisiones de 2026-12-10 al ADR 0027):
// ancho y barra, título y recuento, acciones solo con selección, teclado y
// foco al navegar en escritorio; un solo scroll, migas compactas, casilla
// táctil, sin selección al crear y aviso sin solapar la barra en móvil.

import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { explorerUrl, isMobile, row, shareId, testFolder } from "../support/api";
import { expectNoSeriousViolations } from "../support/axe";
import { SHARES, authFile } from "../support/entorno";

test.use({ storageState: authFile("editora") });

/** Las cajas de dos elementos no se cruzan. */
async function overlaps(a: Locator, b: Locator): Promise<boolean> {
  const [x, y] = [(await a.boundingBox())!, (await b.boundingBox())!];
  return x.x < y.x + y.width && y.x < x.x + x.width && x.y < y.y + y.height && y.y < x.y + x.height;
}

function focusedText(page: Page) {
  return page.evaluate(() => document.activeElement?.textContent ?? "");
}

test.describe("escritorio", () => {
  test.beforeEach(({}, info) => {
    test.skip(isMobile(info), "Solo en el proyecto «escritorio»");
  });

  test("1440 px: título y recuento, barra en una línea y sin scroll de página", async ({
    page,
  }, info) => {
    const files = Object.fromEntries(
      Array.from({ length: 40 }, (_, i) => [`registro-${String(i).padStart(2, "0")}.txt`, "x\n"]),
    );
    const folder = testFolder(info, "ancho", files);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(explorerUrl(await shareId(), folder.name));
    await expect(row(page, "registro-00.txt")).toBeVisible();

    await expect(page.getByRole("heading", { level: 1 })).toHaveText(folder.name);
    await expect(page.getByText("40 elementos")).toBeVisible();
    await expect(page).toHaveTitle(`${folder.name} — Discodrilo`);

    // Con selección, la barra contextual cabe en la misma línea que «Subir».
    await row(page, "registro-00.txt").click();
    const toolbar = page.getByRole("toolbar", { name: "Acciones" });
    await expect(toolbar.getByRole("group", { name: "Selección" })).toBeVisible();
    const tops = await toolbar
      .getByRole("button")
      .evaluateAll((buttons) => buttons.map((b) => Math.round(b.getBoundingClientRect().top)));
    expect(new Set(tops).size).toBe(1);
    // El contenido usa el ancho: la tabla pasa de los 896 px de antes.
    expect((await page.getByRole("grid").boundingBox())!.width).toBeGreaterThan(1000);

    // Un solo scroll: el de la caja de la lista, no el de la página.
    const metrics = await page.evaluate(() => {
      const box = document.querySelector("[role=grid]")!.parentElement!;
      return {
        page: document.documentElement.scrollHeight - window.innerHeight,
        box: box.scrollHeight - box.clientHeight,
      };
    });
    expect(metrics.page).toBeLessThanOrEqual(0);
    expect(metrics.box).toBeGreaterThan(0);
    await expectNoSeriousViolations(page, "explorador con selección");

    // Otras pantallas también dan nombre a la pestaña.
    await page.goto("/papelera");
    await expect(page).toHaveTitle("Papelera — Discodrilo");
    await page.goto("/cuenta");
    await expect(page).toHaveTitle("Mi cuenta — Discodrilo");
    await page.goto("/");
    await expect(page).toHaveTitle("Inicio — Discodrilo");
  });

  test("pocas filas: la caja se ajusta al contenido", async ({ page }, info) => {
    const folder = testFolder(info, "pocas", { "uno.txt": "1\n", "dos.txt": "2\n" });
    await page.goto(explorerUrl(await shareId(), folder.name));
    await expect(row(page, "uno.txt")).toBeVisible();
    const box = await page.evaluate(() => {
      const el = document.querySelector("[role=grid]")!.parentElement!;
      return { height: el.getBoundingClientRect().height, scroll: el.scrollHeight - el.clientHeight };
    });
    // Cabecera + 2 filas de 48 px (+ bordes): nada de caja vacía.
    expect(box.height).toBeLessThan(48 * 4);
    expect(box.scroll).toBe(0);
  });

  test("teclado de explorador y foco al entrar y volver", async ({ page }, info) => {
    const folder = testFolder(info, "teclado", { "a.txt": "a\n", "b.txt": "b\n", "c.txt": "c\n" });
    mkdirSync(join(folder.dir, "sub"), { recursive: true });
    writeFileSync(join(folder.dir, "sub", "dentro.txt"), "d\n");
    await page.goto(explorerUrl(await shareId(), folder.name));
    const [sub, a, b, c] = ["sub", "a.txt", "b.txt", "c.txt"].map((name) => row(page, name));
    await expect(a!).toBeVisible();

    await a!.click();
    await expect(a!).toHaveAttribute("aria-selected", "true");
    // Flecha: mueve el foco y deja seleccionada solo la fila destino.
    await page.keyboard.press("ArrowDown");
    await expect(b!).toBeFocused();
    await expect(b!).toHaveAttribute("aria-selected", "true");
    await expect(a!).toHaveAttribute("aria-selected", "false");
    // Mayús: extiende.
    await page.keyboard.press("Shift+ArrowDown");
    await expect(c!).toBeFocused();
    await expect(b!).toHaveAttribute("aria-selected", "true");
    await expect(c!).toHaveAttribute("aria-selected", "true");
    // Ctrl: solo el foco.
    await page.keyboard.press("Control+ArrowUp");
    await expect(b!).toBeFocused();
    await expect(c!).toHaveAttribute("aria-selected", "true");
    // Espacio: alterna la fila enfocada.
    await page.keyboard.press("Space");
    await expect(b!).toHaveAttribute("aria-selected", "false");
    await expect(page.getByText("1 seleccionado")).toBeVisible();

    // Intro en una carpeta: el foco va a su primera fila.
    await page.keyboard.press("Home");
    await expect(sub!).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(row(page, "dentro.txt")).toBeFocused();
    await expect(page).toHaveTitle("sub — Discodrilo");
    // Atrás: el foco vuelve a la carpeta de la que se viene.
    await page.goBack();
    await expect(sub!).toBeFocused();
    // Igual con la miga.
    await page.keyboard.press("Enter");
    await expect(row(page, "dentro.txt")).toBeFocused();
    await page.getByRole("navigation", { name: "Ruta" }).getByRole("link", { name: folder.name }).click();
    await expect(sub!).toBeFocused();
    expect(await focusedText(page)).toContain("sub");
  });
});

test.describe("móvil", () => {
  test.beforeEach(({}, info) => {
    test.skip(!isMobile(info), "Solo en el proyecto «móvil»");
  });

  test("un solo scroll, migas compactas y casilla táctil", async ({ page }, info) => {
    const folder = testFolder(info, "movil-scroll");
    const deep = join(folder.dir, "n1", "n2", "n3");
    mkdirSync(deep, { recursive: true });
    for (let i = 0; i < 30; i++) writeFileSync(join(deep, `f-${String(i).padStart(2, "0")}.txt`), "x\n");
    await page.goto(explorerUrl(await shareId(), `${folder.name}/n1/n2/n3`));
    await expect(row(page, "f-00.txt")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("n3");
    await expect(page.getByText("30 elementos")).toBeVisible();

    // Migas: share › … › padre › actual, en una sola línea y con enlaces de 44 px.
    const nav = page.getByRole("navigation", { name: "Ruta" });
    await expect(nav.getByRole("link")).toHaveText([SHARES.documentos, "n2", "n3"]);
    expect((await nav.boundingBox())!.height).toBeLessThanOrEqual(48);
    for (const box of await nav.getByRole("link").evaluateAll((links) =>
      links.map((link) => link.getBoundingClientRect().height),
    )) {
      expect(box).toBeGreaterThanOrEqual(44);
    }
    await nav.getByRole("button", { name: "Carpetas intermedias (2)" }).click();
    const levels = nav.getByRole("list", { name: "Carpetas intermedias" });
    await expect(levels.getByRole("link")).toHaveText([folder.name, "n1"]);
    await page.keyboard.press("Escape");
    await expect(levels).toBeHidden();
    // axe con la lista cerrada: abierta tapa a propósito los controles de debajo
    // y la regla target-size lo cuenta como objetivo oculto.
    await expectNoSeriousViolations(page, "migas compactas");

    // Un solo scroll: la lista no se desplaza por dentro, la página sí.
    const metrics = await page.evaluate(() => {
      const box = document.querySelector("[role=grid]")!.parentElement!;
      return {
        page: document.documentElement.scrollHeight - window.innerHeight,
        box: box.scrollHeight - box.clientHeight,
      };
    });
    expect(metrics.box).toBe(0);
    expect(metrics.page).toBeGreaterThan(0);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(row(page, "f-29.txt")).toBeInViewport();

    // Toda la celda de la casilla selecciona (lejos de la casilla de 16 px) y no abre.
    await page.evaluate(() => window.scrollTo(0, 0));
    const target = row(page, "f-01.txt");
    const url = page.url();
    await target.locator("label").tap({ position: { x: 4, y: 6 } });
    await expect(target).toHaveAttribute("aria-selected", "true");
    expect(page.url()).toBe(url);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("barra de selección en una fila, aviso sin solaparla y sin selección al crear", async ({
    page,
  }, info) => {
    const folder = testFolder(info, "movil-barra", {
      "a.txt": "a\n",
      "b.txt": "b\n",
      "borrar.txt": "x\n",
    });
    await page.goto(explorerUrl(await shareId(), folder.name));
    await expect(row(page, "a.txt")).toBeVisible();

    await page.getByRole("checkbox", { name: "Seleccionar a.txt" }).tap();
    await page.getByRole("checkbox", { name: "Seleccionar b.txt" }).tap();
    const bar = page.getByRole("region", { name: "Selección" });
    await expect(bar).toContainText("2 seleccionados");
    // Una sola fila y áreas de 44 px o más.
    expect((await bar.boundingBox())!.height).toBeLessThan(72);
    for (const size of await bar.getByRole("button").evaluateAll((buttons) =>
      buttons.map((b) => [b.getBoundingClientRect().width, b.getBoundingClientRect().height]),
    )) {
      expect(Math.min(...size)).toBeGreaterThanOrEqual(44);
    }
    await expectNoSeriousViolations(page, "barra de selección móvil");

    // Un aviso mientras la barra sigue visible: no se solapan.
    await page.getByRole("button", { name: "Acciones de borrar.txt" }).click();
    await page.getByRole("menuitem", { name: "Eliminar" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Mover a la papelera" }).click();
    const toast = page.getByText("«borrar.txt» se movió a la papelera.");
    await expect(toast).toBeVisible();
    await expect(bar).toBeVisible();
    expect(await overlaps(toast, bar)).toBe(false);

    // Crear una carpeta no deja nada seleccionado: se resalta y enfoca.
    await bar.getByRole("button", { name: "Quitar selección" }).click();
    await expect(bar).toBeHidden();
    await page.getByRole("button", { name: "Subir" }).click();
    await page.getByRole("menuitem", { name: "Nueva carpeta" }).click();
    await page.getByLabel("Nombre de la carpeta").fill("Nueva");
    await page.keyboard.press("Enter");
    await expect(page.getByText("Carpeta «Nueva» creada.")).toBeVisible();
    const created = row(page, "Nueva");
    await expect(created).toBeFocused();
    await expect(created).toHaveAttribute("aria-selected", "false");
    await expect(page.getByRole("region", { name: "Selección" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Subir" })).toBeVisible();
  });
});
