import { expect, test, type Page } from "@playwright/test";
import { API, explorerUrl, isMobile, row, shareId } from "../support/api";
import { SVG_PWNED_GLOBAL, SVG_PWNED_TITLE, TEXT_CONTENT } from "../support/archivos";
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
  await expect(viewer(page).getByText("Página 1 de 1", { exact: true })).toBeVisible();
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
