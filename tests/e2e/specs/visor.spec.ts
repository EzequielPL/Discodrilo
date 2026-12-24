import { expect, test, type Page } from "@playwright/test";
import { API, explorerUrl, isMobile, remPx, row, shareId, testFolder } from "../support/api";
import { SVG_PWNED_GLOBAL, SVG_PWNED_TITLE, TEXT_CONTENT, pdfPages, pngImage } from "../support/archivos";
import { expectNoSeriousViolations } from "../support/axe";
import { authFile } from "../support/entorno";

// `ver` basta para previsualizar.
test.use({ storageState: authFile("lector") });

function viewer(page: Page) {
  return page.getByRole("dialog");
}

/** Valor del global que marcaría el código del SVG si se hubiera ejecutado. */
function svgMark(page: Page) {
  return page.evaluate((name) => (window as unknown as Record<string, unknown>)[name], SVG_PWNED_GLOBAL);
}

async function expectImageLoaded(page: Page, name: string) {
  const image = viewer(page).getByRole("img", { name });
  await expect(image).toBeVisible();
  await expect
    .poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth))
    .toBeGreaterThan(0);
}

test("visor: imagen, svg sin scripts, pdf, texto, no previsualizable; anterior/siguiente y Atrás", async ({
  page,
}, info) => {
  const dialogs: string[] = [];
  page.on("dialog", (dialog) => {
    dialogs.push(dialog.message());
    void dialog.dismiss();
  });

  const folderUrl = explorerUrl(await shareId(), "Visor");
  await page.goto(folderUrl);
  const first = row(page, "a-foto.png");
  await expect(first).toBeVisible();
  if (isMobile(info)) await first.click();
  else await first.dblclick();

  await expect(page).toHaveURL(/\?ver=a-foto\.png$/);
  await expect(viewer(page).getByRole("heading", { name: "a-foto.png" })).toBeVisible();
  await expect(viewer(page).getByText("1 de 5")).toBeVisible();
  await expect(viewer(page).getByRole("button", { name: "Descargar" })).toBeVisible();
  await expectImageLoaded(page, "a-foto.png");

  // SVG: se muestra con <img>, nunca en línea: ni su <script> ni sus
  // manejadores onload/onerror se ejecutan.
  await viewer(page).getByRole("button", { name: "Archivo siguiente" }).click();
  await expect(page).toHaveURL(/\?ver=b-dibujo\.svg$/);
  await expectImageLoaded(page, "b-dibujo.svg");
  await expect(viewer(page).locator("svg image, svg script")).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(await svgMark(page)).toBeUndefined();
  // El título es el de la app para el archivo abierto: el SVG no lo cambia.
  expect(await page.title()).toBe("b-dibujo.svg — Discodrilo");
  expect(await page.title()).not.toBe(SVG_PWNED_TITLE);

  // PDF: renderizado en <canvas> con píxeles pintados.
  await viewer(page).getByRole("button", { name: "Archivo siguiente" }).click();
  await expect(page).toHaveURL(/\?ver=c-manual\.pdf$/);
  // Una sola página: barra con el zoom, sin navegación de páginas ni campo.
  const toolbar = viewer(page).getByRole("toolbar", { name: "Controles del PDF" });
  await expect(toolbar.getByRole("button", { name: "Ajustar al ancho" })).toBeVisible();
  await expect(viewer(page).getByRole("img", { name: "Página 1 de 1" })).toBeAttached();
  await expect(toolbar.getByRole("textbox", { name: "Página" })).toHaveCount(0);
  await expect(toolbar.getByRole("button", { name: /^Página/ })).toHaveCount(0);
  const canvas = viewer(page).locator("canvas");
  await expect
    .poll(
      () =>
        canvas.evaluate((element: HTMLCanvasElement) => {
          const context = element.getContext("2d");
          if (!context || element.width === 0) return 0;
          const { data } = context.getImageData(0, 0, element.width, element.height);
          let painted = 0;
          for (let i = 0; i < data.length; i += 4) {
            if (data[i]! < 200 || data[i + 1]! < 200 || data[i + 2]! < 200) painted++;
          }
          return painted;
        }),
      { timeout: 20_000 },
    )
    .toBeGreaterThan(100);

  // Texto: en <pre> con tipografía monoespaciada (Geist Mono).
  await viewer(page).getByRole("button", { name: "Archivo siguiente" }).click();
  const text = viewer(page).getByLabel("Contenido del archivo");
  await expect(text).toHaveText(TEXT_CONTENT.trimEnd(), { useInnerText: true });
  expect(await text.evaluate((element) => getComputedStyle(element).fontFamily)).toContain(
    "Geist Mono",
  );
  // ADR 0027 §69: con líneas ajustadas, columna centrada de 56,25rem como mucho;
  // sin ajustar, todo el ancho (menos 1rem por lado).
  const column = () =>
    text.evaluate((element) => {
      const style = getComputedStyle(element);
      const left = Number.parseFloat(style.paddingLeft);
      const right = Number.parseFloat(style.paddingRight);
      return { left, right, width: element.clientWidth - left - right };
    });
  const rem = await remPx(page);
  const wrapped = await column();
  expect(wrapped.width).toBeLessThanOrEqual(56.25 * rem + 1);
  expect(Math.abs(wrapped.left - wrapped.right)).toBeLessThanOrEqual(1);
  if (!isMobile(info)) expect(wrapped.left).toBeGreaterThan(rem + 1);
  await viewer(page).getByRole("switch", { name: "Ajustar líneas" }).click();
  const full = await column();
  expect(full.left).toBeCloseTo(rem, 0);
  expect(full.right).toBeCloseTo(rem, 0);
  await viewer(page).getByRole("switch", { name: "Ajustar líneas" }).click();

  // No admitido: aviso con descarga.
  await viewer(page).getByRole("button", { name: "Archivo siguiente" }).click();
  await expect(viewer(page).getByText("No se puede previsualizar")).toBeVisible();
  await expect(viewer(page).getByText("5 de 5")).toBeVisible();
  await expect(viewer(page).getByRole("button", { name: "Archivo siguiente" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );

  // Anterior con la tecla ←.
  await page.keyboard.press("ArrowLeft");
  await expect(page).toHaveURL(/\?ver=d-notas\.txt$/);

  // Atrás del navegador cierra el visor (anterior/siguiente sustituyen la entrada).
  await page.goBack();
  await expect(viewer(page)).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`${folderUrl}$`));
  expect(dialogs).toEqual([]);
  expect(await svgMark(page)).toBeUndefined();
  // Al cerrar el visor vuelve el título de la carpeta.
  expect(await page.title()).toBe("Visor — Discodrilo");
});

test("el SVG abierto directamente tampoco ejecuta scripts (CSP sandbox)", async ({ page }) => {
  const dialogs: string[] = [];
  page.on("dialog", (dialog) => {
    dialogs.push(dialog.message());
    void dialog.dismiss();
  });
  const url = `${API}/shares/${await shareId()}/preview?path=${encodeURIComponent("Visor/b-dibujo.svg")}`;
  const response = await page.goto(url);
  expect(response?.headers()["content-security-policy"]).toContain("sandbox");
  await page.waitForTimeout(500);
  expect(await page.title()).not.toBe(SVG_PWNED_TITLE);
  expect(await svgMark(page)).toBeUndefined();
  expect(dialogs).toEqual([]);
});

// ADR 0027, precisiones 32–36 y 63: ajuste al ancho limitado, páginas continuas
// (solo se pintan las cercanas), el campo sigue al desplazamiento, ir a página
// desplaza, barra del PDF en una fila en móvil, sin navegación con una sola
// página (arriba) y cabecera.
test.describe("visor: PDF de varias páginas y cabecera", () => {
  const MANUAL = "manual-largo.pdf";
  const LONG =
    "Informe trimestral de resultados consolidados del ejercicio fiscal 2026 versión definitiva revisada.txt";

  async function openFile(page: Page, folder: string, name: string) {
    await page.goto(`${explorerUrl(await shareId(), folder)}?ver=${encodeURIComponent(name)}`);
    await expect(viewer(page).getByRole("heading", { name })).toBeVisible();
  }

  async function axeBothThemes(page: Page, screen: string) {
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await expectNoSeriousViolations(page, `${screen} (${colorScheme})`);
    }
  }

  test("ajuste al ancho limitado, páginas continuas, ir a página y barra en una fila", async ({
    page,
  }, info) => {
    const { path: folder } = testFolder(info, "visor-pdf", { [MANUAL]: pdfPages(12) });
    const mobile = isMobile(info);
    await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
    await openFile(page, folder, MANUAL);
    const toolbar = viewer(page).getByRole("toolbar", { name: "Controles del PDF" });
    const pages = viewer(page).getByRole("region", { name: "Páginas del PDF" });
    const pageImg = (n: number) => pages.getByRole("img", { name: `Página ${n} de 12`, exact: true });
    const canvasWidth = async () => (await pages.locator("canvas").first().boundingBox())?.width ?? 0;

    if (mobile) {
      // En móvil sigue ajustando al ancho disponible (390 − 32 de margen = 358 px),
      // que es el 100 % del zoom (§66).
      await expect(toolbar.getByRole("textbox", { name: "Zoom (%)" })).toHaveValue("100");
      await expect.poll(canvasWidth).toBeGreaterThan(340);
      expect(await canvasWidth()).toBeLessThanOrEqual(358);
      // Toda la barra en una sola fila, con áreas táctiles de 44 px y sin desbordar.
      const layout = await toolbar.evaluate((bar) => {
        const items = Array.from(bar.querySelectorAll("button, input, span:not(.sr-only)"))
          .map((element) => element.getBoundingClientRect())
          .filter((rect) => rect.width > 2);
        const centers = items.map((rect) => rect.top + rect.height / 2);
        return {
          spread: Math.max(...centers) - Math.min(...centers),
          height: bar.getBoundingClientRect().height,
          right: Math.max(...items.map((rect) => rect.right)),
          width: document.documentElement.clientWidth,
        };
      });
      expect(layout.spread).toBeLessThan(2);
      expect(layout.height).toBeLessThan(60);
      expect(layout.right).toBeLessThanOrEqual(layout.width);
      for (const control of await toolbar.locator("button, input").all()) {
        const box = (await control.boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.width).toBeGreaterThanOrEqual(44);
      }
    } else {
      // A 1440 px la página no pasa de 56,25rem: 900 px a escala 1, 1012,5 px con
      // la escala de escritorio de 112,5 % (§50), que es el 100 % del zoom (§66).
      expect(await remPx(page)).toBe(18);
      await expect(toolbar.getByRole("textbox", { name: "Zoom (%)" })).toHaveValue("100");
      await expect.poll(canvasWidth).toBeGreaterThan(1000);
      expect(await canvasWidth()).toBeLessThanOrEqual(1013);
    }

    // Páginas continuas: las 12 en el DOM, una debajo de otra y centradas; solo
    // las visibles y sus vecinas tienen canvas (nunca 12 pintados a la vez).
    await expect(pages.getByRole("img")).toHaveCount(12);
    const [one, two] = [(await pageImg(1).boundingBox())!, (await pageImg(2).boundingBox())!];
    expect(two.y).toBeGreaterThan(one.y + one.height);
    expect(Math.abs(two.x - one.x)).toBeLessThan(1);
    const canvases = () => pages.locator("canvas").count();
    expect(await canvases()).toBeLessThanOrEqual(4);
    // Un solo desplazable: el contenedor de las páginas (el diálogo no se desplaza).
    expect(await pages.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    expect(await viewer(page).evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true);

    // Desplazarse actualiza el campo (la página que más ocupa la ventana).
    const field = toolbar.getByRole("textbox", { name: "Página" });
    await expect(field).toHaveValue("1");
    await expect(field).toHaveAttribute("inputmode", "numeric");
    await pages.evaluate((el) => el.scrollTo({ top: el.scrollHeight / 2 }));
    await expect(field).not.toHaveValue("1");
    const middle = Number(await field.inputValue());
    expect(middle).toBeGreaterThanOrEqual(6);
    expect(middle).toBeLessThanOrEqual(7);
    await expect(pageImg(middle)).toBeInViewport();
    expect(await canvases()).toBeLessThanOrEqual(4);
    // La primera ya no tiene canvas: se liberó al salir.
    await expect(pageImg(1).locator("canvas")).toHaveCount(0);
    // Teclado nativo con el foco en las páginas: Fin, Inicio y Av Pág desplazan.
    await pages.focus();
    await page.keyboard.press("End");
    await expect(field).toHaveValue("12");
    await page.keyboard.press("Home");
    await expect(field).toHaveValue("1");
    await page.keyboard.press("PageDown");
    await expect.poll(() => pages.evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
    // El desplazamiento nativo es suave: hasta que se detiene movería el salto siguiente.
    await expect
      .poll(() =>
        pages.evaluate(async (el) => {
          const before = el.scrollTop;
          await new Promise((resolve) => setTimeout(resolve, 150));
          return el.scrollTop - before;
        }),
      )
      .toBe(0);
    await expect(page).toHaveURL(/\?ver=manual-largo\.pdf$/);

    // Ir a página: Intro desplaza hasta ella (arriba, con el hueco encima) y el
    // foco sigue en el campo; la página se pinta.
    await field.fill("7");
    await field.press("Enter");
    await expect(field).toBeFocused();
    await expect(field).toHaveValue("7");
    await expect(pageImg(7)).toBeInViewport({ ratio: 0.3 });
    const offset = (await pageImg(7).boundingBox())!.y - (await pages.boundingBox())!.y;
    expect(offset).toBeGreaterThanOrEqual(0);
    expect(offset).toBeLessThan(24);
    await expect
      .poll(
        () =>
          pageImg(7)
            .locator("canvas")
            .evaluate((element: HTMLCanvasElement) => {
              const context = element.getContext("2d");
              if (!context || element.width === 0) return 0;
              const { data } = context.getImageData(0, 0, element.width, element.height);
              let painted = 0;
              for (let i = 0; i < data.length; i += 4) {
                if (data[i]! < 200 || data[i + 1]! < 200 || data[i + 2]! < 200) painted++;
              }
              return painted;
            }),
        { timeout: 20_000 },
      )
      .toBeGreaterThan(100);
    expect(await canvases()).toBeLessThanOrEqual(4);
    // ← → dentro del campo no cambian de archivo.
    await field.press("ArrowLeft");
    await field.press("ArrowRight");
    await expect(page).toHaveURL(/\?ver=manual-largo\.pdf$/);
    // Fuera de 1..N (o no numérico) vuelve a la actual sin error.
    await field.fill("40");
    await field.press("Enter");
    await expect(field).toHaveValue("7");
    await field.fill("abc");
    await field.blur();
    await expect(field).toHaveValue("7");
    await expect(viewer(page).getByRole("alert")).toHaveCount(0);
    // Al salir del campo con un valor válido, también salta.
    await field.fill("3");
    await field.blur();
    await expect(field).toHaveValue("3");
    await expect(pageImg(3)).toBeInViewport({ ratio: 0.3 });
    // Las flechas de página llevan a la anterior/siguiente.
    await toolbar.getByRole("button", { name: "Página siguiente" }).click();
    await expect(field).toHaveValue("4");
    await expect(pageImg(4)).toBeInViewport({ ratio: 0.3 });

    await axeBothThemes(page, "visor (PDF de varias páginas)");

    // Escape sigue cerrando el visor, también con el foco en el campo.
    await field.focus();
    await field.press("Escape");
    await expect(viewer(page)).toBeHidden();
  });

  test("nombre largo en dos líneas en móvil, ajustar líneas y «Este archivo no existe» sin Descargar", async ({
    page,
  }, info) => {
    const { path: folder } = testFolder(info, "visor-cabecera", { [LONG]: "texto\n" });
    const mobile = isMobile(info);
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    await openFile(page, folder, LONG);

    // El nombre completo en `title`; hasta dos líneas en móvil, una en escritorio.
    const heading = viewer(page).getByRole("heading", { name: LONG });
    await expect(heading).toHaveAttribute("title", LONG);
    const lines = await heading.evaluate(
      (element) => element.clientHeight / parseFloat(getComputedStyle(element).lineHeight),
    );
    expect(Math.round(lines)).toBe(mobile ? 2 : 1);

    // «Ajustar líneas» es un interruptor con estado accesible.
    const wrap = viewer(page).getByRole("switch", { name: "Ajustar líneas" });
    await expect(wrap).toHaveAttribute("aria-checked", "true");
    await wrap.click();
    await expect(wrap).toHaveAttribute("aria-checked", "false");
    if (mobile) expect((await wrap.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await axeBothThemes(page, "visor (texto, nombre largo)");

    // Sin archivo no se ofrece la descarga (deshabilitada parecía activa).
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto(`${explorerUrl(await shareId(), folder)}?ver=no-existe.pdf`);
    await expect(viewer(page).getByRole("heading", { name: "Este archivo no existe" })).toBeVisible();
    await expect(viewer(page).getByRole("button", { name: "Descargar" })).toHaveCount(0);
    await expect(viewer(page).getByRole("button", { name: "Cerrar visor" })).toBeVisible();
    await axeBothThemes(page, "visor (no encontrado)");
  });
});

// ADR 0027 §65–66: el zoom amplía solo la previsualización (Ctrl + rueda en
// escritorio, pellizco en móvil), nunca la página; el PDF va de 10 en 10.
test("zoom de la previsualización sin ampliar la página", async ({ page }, info) => {
  const { path: folder } = testFolder(info, "visor-zoom", {
    "grande.png": pngImage(2400, 1200, (x, y) => [x % 256, y % 256, 120]),
    "manual.pdf": pdfPages(2),
  });
  const mobile = isMobile(info);
  const pageScale = () => page.evaluate(() => window.visualViewport?.scale ?? 1);
  await page.goto(`${explorerUrl(await shareId(), folder)}?ver=grande.png`);
  await expectImageLoaded(page, "grande.png");
  const image = viewer(page).getByRole("img", { name: "grande.png" });
  const region = viewer(page).getByRole("region", { name: "Imagen" });
  const percent = viewer(page)
    .getByRole("toolbar", { name: "Controles de la imagen" })
    .getByRole("textbox", { name: "Zoom (%)" });
  // Ajustada a la ventana: menos del 100 % (la imagen es más grande).
  await expect.poll(async () => Number(await percent.inputValue())).toBeLessThan(100);
  const fitted = Number(await percent.inputValue());
  const width = async () => (await image.boundingBox())!.width;
  const before = await width();
  const box = (await region.boundingBox())!;
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

  if (mobile) {
    // Pellizco real de dos dedos (CDP): amplía la imagen, no la página.
    const cdp = await page.context().newCDPSession(page);
    const fingers = (gap: number) => [
      { x: center.x - gap, y: center.y, id: 1 },
      { x: center.x + gap, y: center.y, id: 2 },
    ];
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: fingers(40) });
    for (const gap of [60, 80, 100, 120]) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: fingers(gap) });
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } else {
    await page.mouse.move(center.x, center.y);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -100);
    await page.mouse.wheel(0, -100);
    await page.keyboard.up("Control");
  }
  await expect.poll(async () => Number(await percent.inputValue())).toBeGreaterThan(fitted * 1.4);
  expect(await width()).toBeGreaterThan(before * 1.4);
  expect(await pageScale()).toBe(1);
  // La cabecera del visor no cambia de tamaño.
  expect((await viewer(page).getByRole("button", { name: "Cerrar visor" }).boundingBox())!.width).toBeLessThan(
    60,
  );

  // Doble clic (o doble toque) vuelve a ajustar.
  await region.dblclick({ position: { x: 20, y: 20 } });
  await expect(percent).toHaveValue(String(fitted));

  // PDF: se abre al 100 % y los botones van de 10 en 10.
  await page.goto(`${explorerUrl(await shareId(), folder)}?ver=manual.pdf`);
  const pdfBar = viewer(page).getByRole("toolbar", { name: "Controles del PDF" });
  const pdfPercent = pdfBar.getByRole("textbox", { name: "Zoom (%)" });
  const firstPage = viewer(page).getByRole("img", { name: "Página 1 de 2" });
  await expect(pdfPercent).toHaveValue("100");
  const pageWidth = async () => (await firstPage.boundingBox())!.width;
  const base = await pageWidth();
  await pdfBar.getByRole("button", { name: "Ampliar" }).click();
  await expect(pdfPercent).toHaveValue("110");
  // Los huecos se redondean a px enteros (como el canvas): margen de 2 px.
  await expect.poll(async () => Math.abs((await pageWidth()) - base * 1.1)).toBeLessThan(2);
  await pdfPercent.fill("50");
  await pdfPercent.press("Enter");
  await expect.poll(async () => Math.abs((await pageWidth()) - base * 0.5)).toBeLessThan(2);
  expect(await pageScale()).toBe(1);
});
