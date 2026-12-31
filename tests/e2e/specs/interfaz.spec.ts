// Mejoras de interfaz del explorador (precisiones de 2026-12-10 al ADR 0027):
// ancho y barra, título y recuento, acciones solo con selección, teclado y
// foco al navegar en escritorio; un solo scroll, migas compactas, casilla
// táctil, sin selección al crear y aviso sin solapar la barra en móvil.
// Detalles (precisiones de 2026-12-11, §37–43): áreas de 44 px, insignias de
// permiso, borrado múltiple con «Deshacer» (§113), «Renombrar» y Papelera según acceso.
// Barra móvil al pie (§114) y sesión en la cabecera (§115).
// Menú lateral (§67, §101): con muchos discos y carpetas solo se desplaza su lista; se
// pliegan y la barra no se ve en reposo (§122).
// Usuario al pie del menú (§89).

import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { explorerUrl, isMobile, openSearch, remPx, row, shareId, testFolder } from "../support/api";
import { expectNoSeriousViolations } from "../support/axe";
import { SHARES, SHARES_DIR, authFile } from "../support/entorno";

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
    await page.goto(explorerUrl(await shareId(), folder.path));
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
    await page.goto(explorerUrl(await shareId(), folder.path));
    await expect(row(page, "uno.txt")).toBeVisible();
    const box = await page.evaluate(() => {
      const el = document.querySelector("[role=grid]")!.parentElement!;
      return { height: el.getBoundingClientRect().height, scroll: el.scrollHeight - el.clientHeight };
    });
    // Cabecera + 2 filas de 3rem (+ bordes): nada de caja vacía.
    expect(box.height).toBeLessThan(3 * (await remPx(page)) * 4);
    expect(box.scroll).toBe(0);
  });

  test("teclado de explorador y foco al entrar y volver", async ({ page }, info) => {
    const folder = testFolder(info, "teclado", { "a.txt": "a\n", "b.txt": "b\n", "c.txt": "c\n" });
    mkdirSync(join(folder.dir, "sub"), { recursive: true });
    writeFileSync(join(folder.dir, "sub", "dentro.txt"), "d\n");
    await page.goto(explorerUrl(await shareId(), folder.path));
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

  // ADR 0027 §50: 112,5 % de 1024 a 1535 px y 125 % desde 1536 px.
  for (const { width, height, rem } of [
    { width: 1280, height: 720, rem: 18 },
    { width: 1920, height: 1080, rem: 20 },
  ]) {
    test(`escala de escritorio a ${width} px: la fila virtual mide lo mismo que su posición`, async ({
      page,
    }, info) => {
      // Dentro de Proyectos, no en la raíz de Documentos (otras pruebas buscan sus filas).
      const folder = `Proyectos/filas-${width}-${info.project.name}-${info.retry}`;
      const dir = join(SHARES_DIR, SHARES.documentos, folder);
      mkdirSync(dir, { recursive: true });
      for (let i = 0; i < 80; i++) writeFileSync(join(dir, `fila-${String(i).padStart(2, "0")}.txt`), "x\n");
      await page.setViewportSize({ width, height });
      await page.goto(explorerUrl(await shareId(), folder));
      await expect(row(page, "fila-00.txt")).toBeVisible();
      expect(await remPx(page)).toBe(rem);

      const geometry = () =>
        page.evaluate(() => {
          const grid = document.querySelector("[role=grid]")!;
          const header = grid.querySelector("[role=row][aria-rowindex='1']")!.getBoundingClientRect();
          const rows = [...grid.querySelectorAll<HTMLElement>("[role=row][data-index]")]
            .map((el) => ({ index: Number(el.dataset.index), rect: el.getBoundingClientRect() }))
            .sort((a, b) => a.index - b.index)
            .map(({ index, rect }) => ({ index, top: rect.top, height: rect.height }));
          return { header: { top: header.top, height: header.height }, rows };
        });
      const check = (g: Awaited<ReturnType<typeof geometry>>) => {
        // La cabecera (CSS `h-row`) y cada fila (alto del virtualizador) miden 3rem.
        expect(g.header.height).toBeCloseTo(3 * rem, 1);
        expect(g.rows.length).toBeGreaterThan(5);
        for (const r of g.rows) expect(r.height).toBeCloseTo(3 * rem, 1);
        // Consecutivas: cada una empieza donde acaba la anterior (sin solapes ni huecos).
        for (let i = 1; i < g.rows.length; i++) {
          const [prev, cur] = [g.rows[i - 1]!, g.rows[i]!];
          if (cur.index !== prev.index + 1) continue;
          expect(cur.top - prev.top).toBeCloseTo(prev.height, 1);
        }
      };

      const start = await geometry();
      // La primera fila empieza justo bajo la cabecera de columnas.
      expect(start.rows[0]!.index).toBe(0);
      expect(start.rows[0]!.top - start.header.top).toBeCloseTo(start.header.height, 1);
      check(start);

      // A media lista (filas que el virtualizador pinta después) y al final.
      for (const fraction of [0.5, 1]) {
        await page.evaluate((f) => {
          const box = document.querySelector("[role=grid]")!.parentElement!;
          box.scrollTop = (box.scrollHeight - box.clientHeight) * f;
        }, fraction);
        await page.waitForTimeout(100);
        check(await geometry());
      }
      await expect(row(page, "fila-79.txt")).toBeVisible();
      // La última fila no queda tapada: acaba dentro de la caja.
      const [last, box] = await Promise.all([
        row(page, "fila-79.txt").boundingBox(),
        page.locator("[role=grid]").locator("..").boundingBox(),
      ]);
      expect(last!.y + last!.height).toBeLessThanOrEqual(box!.y + box!.height + 1);
    });
  }
});

test.describe("Inicio", () => {
  test.beforeEach(({}, info) => {
    test.skip(isMobile(info), "Solo en el proyecto «escritorio»");
  });

  // ADR 0027 §51: mismo ancho y alineación que el explorador, no la columna estrecha.
  for (const { width, height } of [
    { width: 1440, height: 900 },
    { width: 1920, height: 1080 },
  ]) {
    test(`a ${width} px usa el mismo ancho que el explorador`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto(explorerUrl(await shareId()));
      await expect(row(page, "notas.txt")).toBeVisible();
      const files = page.getByRole("grid", { name: `Archivos de ${SHARES.documentos}` });
      const grid = (await files.locator("..").boundingBox())!;

      await page.goto("/");
      // Sin franja de bienvenida (§75): el h1 y el mosaico marcan la columna.
      const title = page.getByRole("heading", { level: 1 });
      await expect(title).toHaveText("Inicio");
      const cards = page.getByRole("list", { name: "Carpetas compartidas" });
      await expect(cards.getByRole("listitem").first()).toBeVisible();
      const [heading, list, card] = await Promise.all([
        title.boundingBox(),
        cards.boundingBox(),
        cards.getByRole("listitem").first().boundingBox(),
      ]);
      // Misma columna que la caja del explorador.
      expect(Math.abs(heading!.x - grid.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(list!.x - grid.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(list!.width - grid.width)).toBeLessThanOrEqual(1);
      expect(list!.width).toBeGreaterThan(1000);
      // Mosaico alineado a la izquierda, con tarjetas de ancho limitado.
      expect(Math.abs(card!.x - list!.x)).toBeLessThanOrEqual(1);
      expect(card!.width).toBeLessThan(list!.width / 2);
      // Sin scroll horizontal.
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
      ).toBeLessThanOrEqual(0);
    });
  }
});

test.describe("menú lateral", () => {
  test.beforeEach(({}, info) => {
    test.skip(isMobile(info), "Solo en el proyecto «escritorio»");
  });

  // ADR 0027 §67: si las carpetas no caben, solo su lista se desplaza y las
  // secciones siguen a la vista, también al desplazar la página. La lista de
  // carpetas se simula (las reales se detectan al arrancar el servidor).
  test("con muchas carpetas solo se desplaza su lista; se pliegan", async ({ page }) => {
    const shares = Array.from({ length: 22 }, (_, index) => ({
      id: `simulada-${index}`,
      name: index < 2 ? `Disco ${index + 1}` : `Carpeta ${String(index - 1).padStart(2, "0")}`,
      kind: index < 2 ? "disk" : "folder",
      access: "edit",
      read_only: false,
      free_bytes: null,
      total_bytes: null,
      low_space: false,
      disk: null,
      inside: null,
    }));
    await page.route("**/api/v1/shares", (route) => route.fulfill({ json: { shares } }));
    await page.setViewportSize({ width: 1280, height: 600 });
    await page.goto("/cuenta");
    const nav = page.getByRole("navigation", { name: "Principal" });
    const folders = nav.getByRole("list", { name: "Carpetas" });
    await expect(folders.getByRole("link")).toHaveCount(20);
    // Lo que se desplaza es la caja común de los discos y las carpetas (§101).
    const scroller = folders.locator("../..");
    const trash = nav.getByRole("link", { name: "Papelera" });

    expect(await scroller.evaluate((box) => box.scrollHeight > box.clientHeight)).toBe(true);
    const fade = nav.getByTestId("carpetas-degradado");
    await expect(fade).toBeVisible();
    const bottom = (await trash.boundingBox())!;
    const user = (await nav.getByRole("button", { name: /^Usuario: / }).boundingBox())!;
    expect(bottom.y + bottom.height).toBeLessThanOrEqual(user.y);
    expect(user.y + user.height).toBeLessThanOrEqual(600);
    // Se ven al menos dos carpetas.
    expect((await scroller.boundingBox())!.height).toBeGreaterThanOrEqual(80);

    // Al final de la lista ya no hay degradado.
    await scroller.evaluate((box) => box.scrollTo({ top: box.scrollHeight }));
    await expect(fade).toBeHidden();

    // Con la página desplazada, el menú sigue entero a la vista.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    if (await page.evaluate(() => window.scrollY > 0)) {
      const home = (await nav.getByRole("link", { name: "Inicio" }).boundingBox())!;
      const again = (await trash.boundingBox())!;
      expect(home.y).toBeGreaterThanOrEqual(0);
      expect(again.y + again.height).toBeLessThanOrEqual(user.y);
    }

    // La barra no se ve en reposo: solo con el ratón encima o el foco del teclado dentro.
    const thumb = () =>
      scroller.evaluate((box) => getComputedStyle(box, "::-webkit-scrollbar-thumb").backgroundColor);
    const hidden = "rgba(0, 0, 0, 0)";
    await page.mouse.move(900, 300);
    await expect.poll(thumb).toBe(hidden);
    await scroller.hover();
    await expect.poll(thumb).not.toBe(hidden);
    await page.mouse.move(900, 300);
    await expect.poll(thumb).toBe(hidden);
    await nav.getByRole("link", { name: "Inicio" }).focus();
    await page.keyboard.press("Tab");
    await expect(nav.getByRole("button", { name: "Discos 2" })).toBeFocused();
    await expect.poll(thumb).not.toBe(hidden);

    // Cada título pliega lo suyo; al recargar sigue igual (§122).
    await expectNoSeriousViolations(page, "menú lateral con grupos");
    const toggle = nav.getByRole("button", { name: "Carpetas 20" });
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(folders).toBeHidden();
    await expect(fade).toBeHidden();
    await expectNoSeriousViolations(page, "menú lateral con carpetas plegadas");
    await page.reload();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(folders.getByRole("link")).toHaveCount(20);
  });

  // §161: el ancho solo descubre o tapa el contenido, que no se recoloca.
  test("al desplegar y contraer el menú lateral nada se mueve de su sitio", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(explorerUrl(await shareId()));
    await expect(row(page, "notas.txt")).toBeVisible();
    const nav = page.getByRole("navigation", { name: "Principal" });
    const toggle = nav.getByRole("button", { name: "Menú lateral" });
    /** Pulsa el botón con la transición parada y mide el menú en varios momentos. */
    const steps = () =>
      nav.evaluate(async (element) => {
        const left = (selector: string) =>
          Math.round(element.querySelector(selector)!.getBoundingClientRect().left);
        element.querySelector<HTMLElement>('button[aria-label="Menú lateral"]')!.click();
        await new Promise(requestAnimationFrame);
        const [transition] = element.getAnimations();
        transition!.pause();
        const measured = [0, 40, 80, 120].map((time) => {
          transition!.currentTime = time;
          return {
            width: Math.round(element.getBoundingClientRect().width),
            icon: left('a[href="/"] svg'),
            text: left('a[href="/"] > span:last-child'),
            toggle: left('button[aria-label="Menú lateral"]'),
          };
        });
        transition!.finish();
        return measured;
      });
    const places = (list: Awaited<ReturnType<typeof steps>>) =>
      new Set(list.map(({ icon, text, toggle: button }) => `${icon} ${text} ${button}`));

    const closing = await steps();
    await expect.poll(async () => Math.round((await nav.boundingBox())!.width)).toBe(72);
    await expect(toggle).toBeFocused();
    const opening = await steps();
    await expect.poll(async () => Math.round((await nav.boundingBox())!.width)).toBe(270);
    await expect(toggle).toBeFocused();
    // El ancho sí cambia; lo de dentro, no, y está donde queda al final.
    expect(new Set(opening.map(({ width }) => width)).size).toBe(4);
    expect(places([...closing, ...opening]).size).toBe(1);
    const end = await nav.getByRole("link", { name: "Inicio" }).locator("svg").boundingBox();
    expect(Math.round(end!.x)).toBe(opening[0]!.icon);
  });

  // §87: menú de todo el alto de la ventana, que se contrae a solo iconos.
  test("el menú lateral ocupa todo el alto, se contrae a iconos y se recuerda", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(explorerUrl(await shareId()));
    await expect(row(page, "notas.txt")).toBeVisible();
    const nav = page.getByRole("navigation", { name: "Principal" });
    const toggle = nav.getByRole("button", { name: "Menú lateral" });
    const box = (await nav.boundingBox())!;
    expect(box.y).toBe(0);
    expect(box.height).toBeGreaterThanOrEqual(720);
    const logo = nav.getByRole("img", { name: "discodrilo" });
    await expect(logo).toBeVisible();

    const main = page.getByRole("main");
    const icon = nav.getByRole("link", { name: "Inicio" }).locator("svg");
    const before = (await main.boundingBox())!.width;
    const iconBefore = (await icon.boundingBox())!;
    const width = async () => Math.round((await nav.boundingBox())!.width);
    await toggle.click();
    // 4rem con la escala de escritorio (112,5 %).
    await expect.poll(width).toBe(72);
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(logo).toHaveCount(0);
    expect((await main.boundingBox())!.width).toBeGreaterThan(before + 150);
    // Los iconos no se mueven de su sitio.
    const iconAfter = (await icon.boundingBox())!;
    expect(iconAfter.x).toBeCloseTo(iconBefore.x, 0);
    expect(iconAfter.y).toBeCloseTo(iconBefore.y, 0);
    await expectNoSeriousViolations(page, "menú lateral contraído");

    await page.reload();
    await expect(row(page, "notas.txt")).toBeVisible();
    expect(await width()).toBe(72);
    await toggle.click();
    await expect(logo).toBeVisible();
    await expect.poll(width).toBe(270);
  });

  // §89: el usuario, al pie de la ventana; su menú, entero a la vista en ambos estados.
  for (const colorScheme of ["light", "dark"] as const) {
    test(`usuario al pie: nombre o inicial, y menú con «Mi cuenta» y «Cerrar sesión» (${colorScheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.goto(explorerUrl(await shareId()));
      await expect(row(page, "notas.txt")).toBeVisible();
      const nav = page.getByRole("navigation", { name: "Principal" });
      const user = nav.getByRole("button", { name: "Usuario: editora", exact: true });
      const initial = user.getByText("E", { exact: true });
      const items = nav.getByRole("menu", { name: "Usuario: editora" }).getByRole("menuitem");
      const item = nav.getByRole("menuitem", { name: "Cerrar sesión" });
      const name = user.getByText("editora", { exact: true });
      await expect(name).toBeVisible();
      const at = (await initial.boundingBox())!;
      const box = (await user.boundingBox())!;
      expect(box.y + box.height).toBeGreaterThan(720 - 20);
      expect(box.y + box.height).toBeLessThanOrEqual(720);

      await user.click();
      await expect(items).toHaveText(["Mi cuenta", "Cerrar sesión"]);
      await expect(items.first()).toBeFocused();
      const above = (await nav.getByRole("menu").boundingBox())!;
      expect(above.y + above.height).toBeLessThanOrEqual(box.y);
      await expectNoSeriousViolations(page, `menú del usuario (${colorScheme})`);
      await page.keyboard.press("Escape");
      await expect(user).toBeFocused();

      // Contraído: solo la inicial, en el mismo sitio, y el menú sobre el contenido.
      await nav.getByRole("button", { name: "Menú lateral" }).click();
      await expect(name).toHaveCount(0);
      const after = (await initial.boundingBox())!;
      expect(after.x).toBeCloseTo(at.x, 0);
      expect(after.y).toBeCloseTo(at.y, 0);
      await user.click();
      await expect(items.first()).toBeFocused();
      const beside = (await nav.getByRole("menu").boundingBox())!;
      expect(beside.x).toBeGreaterThanOrEqual(72);
      expect(beside.y + beside.height).toBeLessThanOrEqual(720);
      await expectNoSeriousViolations(page, `menú del usuario, contraído (${colorScheme})`);
      // Un clic real: nada del contenido lo tapa.
      await item.click({ trial: true });
      await page.getByRole("main").click({ position: { x: 600, y: 5 } });
      await expect(nav.getByRole("menu")).toHaveCount(0);

      // En escritorio no hay barra superior (§93).
      await page.goto("/cuenta");
      await expect(page.getByRole("heading", { level: 1, name: "Mi cuenta" })).toBeVisible();
      await expect(page.getByRole("banner")).toHaveCount(0);
    });
  }

  test("sin carpetas, un aviso en la columna", async ({ page }) => {
    await page.route("**/api/v1/shares", (route) => route.fulfill({ json: { shares: [] } }));
    await page.goto("/cuenta");
    const nav = page.getByRole("navigation", { name: "Principal" });
    await expect(nav.getByText("Todavía no tienes acceso a ninguna carpeta.")).toBeVisible();
    await expect(nav.getByRole("button", { name: "Usuario: editora", exact: true })).toBeVisible();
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
    await page.goto(explorerUrl(await shareId(), `${folder.path}/n1/n2/n3`));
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
    await nav.getByRole("button", { name: "Carpetas intermedias (3)" }).click();
    const levels = nav.getByRole("list", { name: "Carpetas intermedias" });
    await expect(levels.getByRole("link")).toHaveText(["Proyectos", folder.name, "n1"]);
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
    await page.goto(explorerUrl(await shareId(), folder.path));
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
    const toast = page.getByText("«borrar.txt» se movió a la papelera.");
    await expect(toast).toBeVisible();
    await expect(bar).toBeVisible();
    expect(await overlaps(toast, bar)).toBe(false);
    expect(await overlaps(page.getByRole("button", { name: "Deshacer" }), bar)).toBe(false);

    // Crear una carpeta no deja nada seleccionado: se resalta y enfoca.
    await bar.getByRole("button", { name: "Quitar selección" }).click();
    await expect(bar).toBeHidden();
    await page.getByRole("button", { name: "Subir" }).click();
    await page.getByRole("menuitem", { name: "Crear carpeta" }).click();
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

/** Alto y ancho (redondeados) de cada elemento. */
function sizes(locator: Locator) {
  return locator.evaluateAll((elements) =>
    elements.map((el) => {
      const box = el.getBoundingClientRect();
      return { width: Math.round(box.width), height: Math.round(box.height) };
    }),
  );
}

test.describe("detalles", () => {
  test("botones de 44 px en móvil y 2,5rem en escritorio, borrado múltiple y «Renombrar»", async ({
    page,
  }, info) => {
    const names = Array.from({ length: 7 }, (_, i) => `doc-${i + 1}.txt`);
    // Dentro de Proyectos y no en la raíz de Documentos: otra carpeta en la raíz
    // deja «notas.txt» fuera de la lista virtualizada en móvil (accesibilidad.spec).
    const folder = `Proyectos/detalles-${isMobile(info) ? "movil" : info.project.name}-${info.retry}`;
    const dir = join(SHARES_DIR, SHARES.documentos, folder);
    mkdirSync(dir, { recursive: true });
    for (const name of names) writeFileSync(join(dir, name), "x\n");
    await page.goto(explorerUrl(await shareId(), folder));
    await expect(row(page, "doc-1.txt")).toBeVisible();
    await expect(page.getByTitle("Permiso: Editar", { exact: true })).toBeVisible();

    const mobile = isMobile(info);
    // En escritorio las medidas van en rem y crecen con la escala (§50): 40 y 32 px a escala 1.
    const rem = await remPx(page);
    const download = page.getByRole("button", { name: mobile ? "Descargar todo" : "Descargar carpeta" });
    // En móvil el usuario está en la cabecera (§115).
    const user = page.getByRole("button", { name: /^Usuario: / });
    for (const size of await sizes(mobile ? download.or(user) : download)) {
      if (mobile) expect(size.height).toBeGreaterThanOrEqual(44);
      else expect(size.height).toBeCloseTo(2.5 * rem, 0);
    }
    const box = await openSearch(page);
    await box.fill("zzz");
    const [clear] = await sizes(page.getByRole("button", { name: "Borrar búsqueda" }));
    if (mobile) expect(Math.min(clear!.width, clear!.height)).toBe(44);
    else expect(Math.min(clear!.width, clear!.height)).toBeCloseTo(2.5 * rem, 0);
    await page.getByRole("button", { name: "Borrar búsqueda" }).click();
    await expect(box).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(row(page, "doc-1.txt")).toBeVisible();

    // Borrado múltiple: sin preguntar, y «Deshacer» los devuelve todos (§113).
    if (mobile) {
      for (const name of names) await page.getByRole("checkbox", { name: `Seleccionar ${name}` }).tap();
      await page.getByRole("region", { name: "Selección" }).getByRole("button", { name: "Eliminar" }).tap();
    } else {
      await row(page, "doc-1.txt").click();
      await page.keyboard.press("Control+a");
      await page
        .getByRole("toolbar", { name: "Acciones" })
        .getByRole("button", { name: "Eliminar", exact: true })
        .click();
    }
    await expect(page.getByText("Se movieron 7 elementos a la papelera.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Esta carpeta está vacía" })).toBeVisible();
    const undo = page.getByRole("button", { name: "Deshacer" });
    // Con el aviso aún entrando, la medida puede quedarse en 43,99….
    if (mobile) expect((await undo.boundingBox())!.height).toBeCloseTo(44, 1);
    await undo.click();
    await expect(page.getByText("Se restauraron 7 elementos.")).toBeVisible();
    await expect(row(page, "doc-1.txt")).toBeVisible();

    // Renombrar: título corto; el nombre está en el campo.
    if (mobile) {
      await page.getByRole("checkbox", { name: "Seleccionar doc-1.txt" }).tap();
      await page.getByRole("region", { name: "Selección" }).getByRole("button", { name: "Renombrar" }).tap();
    } else {
      await row(page, "doc-1.txt").click();
      await page.getByRole("toolbar", { name: "Acciones" }).getByRole("button", { name: "Renombrar" }).click();
    }
    const rename = page.getByRole("dialog", { name: "Renombrar", exact: true });
    await expect(rename.getByRole("heading")).toHaveText("Renombrar");
    await expect(rename.getByLabel("Nuevo nombre")).toHaveValue("doc-1.txt");
    await rename.getByRole("button", { name: "Cancelar" }).click();
  });

  for (const colorScheme of ["light", "dark"] as const) {
    test(`insignias de permiso con contraste AA (${colorScheme === "light" ? "claro" : "oscuro"})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await page.goto("/");
      const cards = page.getByRole("list", { name: "Carpetas compartidas" });
      await expect(cards.getByRole("listitem")).toHaveCount(2);
      // Poder editar es lo normal y no se dice; solo se señala lo que no se puede (§115).
      await expect(page.getByTitle(/^Permiso:/)).toHaveCount(0);
      await expectNoSeriousViolations(page, `inicio (${colorScheme})`);
      await page.goto(explorerUrl(await shareId()));
      await expect(page.getByTitle("Permiso: Editar", { exact: true })).toBeVisible();
      await expectNoSeriousViolations(page, `insignia (${colorScheme})`);
    });
  }

  test.describe("lector (`ver`)", () => {
    test.use({ storageState: authFile("lector") });

    test("insignia «Ver» en otro tono y sin Papelera ni Transferencias en el menú", async ({ page }, info) => {
      await page.goto("/");
      const badge = page.getByTitle("Permiso: Ver", { exact: true });
      await expect(badge).toBeVisible();
      // No se estira a todo el ancho de la tarjeta.
      const card = page.getByRole("list", { name: "Carpetas compartidas" }).getByRole("listitem").first();
      expect((await badge.boundingBox())!.width).toBeLessThan((await card.boundingBox())!.width * 0.8);
      const nav = page.getByRole("navigation", { name: "Principal" });
      // En móvil la barra no lista carpetas (§114).
      await expect(nav.getByRole("link", { name: SHARES.documentos })).toHaveCount(isMobile(info) ? 0 : 1);
      await expect(nav.getByRole("link", { name: "Papelera" })).toHaveCount(0);
      // No puede subir ni ha subido nada (§149).
      await expect(nav.getByRole("link", { name: "Transferencias" })).toHaveCount(0);
      // Tono neutro (texto `muted`), distinto del acento de «Editar».
      await expect(badge).toHaveClass(/text-muted/);
      await expectNoSeriousViolations(page, "inicio del lector");
    });
  });

  test("con «editar» el menú ofrece la Papelera", async ({ page }) => {
    await page.goto("/");
    const nav = page.getByRole("navigation", { name: "Principal" });
    await expect(nav.getByRole("link", { name: "Papelera" })).toHaveAttribute("href", "/papelera");
  });

  test("móvil: sin ser admin, tres secciones con su texto a 360 px", async ({ page }, info) => {
    test.skip(!isMobile(info), "Solo en el proyecto «móvil»");
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto("/transferencias");
    const nav = page.getByRole("navigation", { name: "Principal" });
    await expect(nav.getByRole("listitem")).toHaveText(["Inicio", "Transferencias", "Papelera"]);
    await expect(nav.getByRole("link", { name: "Transferencias" })).toHaveAttribute("aria-current", "page");
    expect(await nav.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  });

  test.describe("admin", () => {
    test.use({ storageState: authFile("admin") });

    // §114: al pie de la ventana, cada sección con su icono y su nombre a la vista, en una
    // fila de 44 px o más; la sesión, en la cabecera (§115). A 360 y 390 px.
    for (const width of [360, 390]) {
      test(`móvil: barra al pie con cinco secciones a ${width} px`, async ({ page }, info) => {
        test.skip(!isMobile(info), "Solo en el proyecto «móvil»");
        await page.setViewportSize({ width, height: 740 });
        await page.goto("/papelera");
        await expect(page.getByRole("heading", { name: "Papelera", level: 1 })).toBeVisible();
        const nav = page.getByRole("navigation", { name: "Principal" });
        const labels = ["Inicio", "Transferencias", "Papelera", "Usuarios", "Ajustes"];
        await expect(nav.getByRole("listitem")).toHaveText(labels);
        await expect(nav.getByRole("list", { name: "Carpetas" })).toHaveCount(0);
        const bar = (await nav.boundingBox())!;
        expect(Math.round(bar.y + bar.height)).toBe(740);
        // Una sola fila, sin cruzarse, sin desplazamiento ni desbordar la página.
        const boxes = await nav.getByRole("link").evaluateAll((links) =>
          links.map((link) => {
            const { x, y, width, height } = link.getBoundingClientRect();
            return { x, y, width, height };
          }),
        );
        let right = 0;
        for (const box of boxes) {
          expect(Math.abs(box.y - boxes[0]!.y)).toBeLessThanOrEqual(1);
          expect(box.height).toBeGreaterThanOrEqual(44);
          expect(box.width).toBeGreaterThanOrEqual(44);
          expect(box.x).toBeGreaterThanOrEqual(right);
          right = box.x + box.width;
        }
        expect(right).toBeLessThanOrEqual(width);
        expect(await nav.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        await expect(nav.getByRole("link", { name: "Papelera" })).toHaveAttribute("aria-current", "page");
        await expect(nav.getByRole("link", { name: "Inicio" })).not.toHaveAttribute("aria-current");
        for (const colorScheme of ["light", "dark"] as const) {
          await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
          await expectNoSeriousViolations(page, `barra móvil ${width} (${colorScheme})`);
        }
        await nav.getByRole("link", { name: "Ajustes" }).tap();
        await expect(page.getByRole("heading", { name: "Ajustes", level: 1 })).toBeVisible();

        // La sesión: arriba, con un menú que cabe en la ventana.
        const user = page.getByRole("banner").getByRole("button", { name: "Usuario: admin, Administrador" });
        const [size] = await sizes(user);
        expect(Math.min(size!.width, size!.height)).toBeGreaterThanOrEqual(44);
        await user.tap();
        const menu = page.getByRole("menu", { name: "Usuario: admin" });
        await expect(menu.getByRole("menuitem")).toHaveText(["Mi cuenta", "Cerrar sesión"]);
        const open = (await menu.boundingBox())!;
        expect(open.x).toBeGreaterThanOrEqual(0);
        expect(open.x + open.width).toBeLessThanOrEqual(width);
        for (const { height } of await sizes(menu.getByRole("menuitem"))) {
          expect(height).toBeGreaterThanOrEqual(44);
        }
        await expectNoSeriousViolations(page, `menú del usuario en móvil a ${width} px`);
        await menu.getByRole("menuitem", { name: "Mi cuenta" }).tap();
        await expect(page.getByRole("heading", { name: "Mi cuenta", level: 1 })).toBeVisible();
      });
    }
  });
});
