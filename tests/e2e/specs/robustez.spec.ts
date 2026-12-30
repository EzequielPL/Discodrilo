import { expect, test, type Page } from "@playwright/test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { API, actOn, explorerUrl, isMobile, remPx, row, shareId, testFolder } from "../support/api";
import { authFile } from "../support/entorno";

// Fallos vistos al usar la 1.2.2 a diario (ADR 0024 §16 y 0027 §156–160).
test.use({ storageState: authFile("editora") });

async function overflow(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

test("los números se ordenan por su valor y los textos de Windows se leen", async ({ page }, info) => {
  const csv = Buffer.from("\uFEFFartículo\taño\r\nCanción\t2025\r\n", "utf16le");
  const folder = testFolder(info, "windows", {
    "Factura 10.txt": Buffer.from("Canción, año: 12 €".replace("€", "\x80"), "latin1"),
    "Factura 2.csv": csv,
    "Factura 1.txt": "Canción, año\n",
  });
  await page.goto(explorerUrl(await shareId(), folder.path));
  const names = page.getByRole("grid").getByText(/^Factura \d+\./);
  await expect(names).toHaveText(["Factura 1.txt", "Factura 2.csv", "Factura 10.txt"]);

  await page.goto(`${explorerUrl(await shareId(), folder.path)}?ver=Factura 10.txt`);
  const text = page.getByRole("dialog").getByLabel("Contenido del archivo");
  await expect(text).toHaveText("Canción, año: 12 €");
  await page.goto(`${explorerUrl(await shareId(), folder.path)}?ver=Factura 2.csv`);
  await expect(text).toContainText("artículo");
  await expect(text).toContainText("Canción");
});

test("una foto cortada se ve hasta donde llega y se avisa; una entera, sin aviso", async ({ page }, info) => {
  // Un JPEG de verdad, hecho por el navegador.
  await page.setContent("<body style='margin:0;background:linear-gradient(45deg,#063,#fc6,#06c)'>");
  const photo = await page.screenshot({ type: "jpeg", quality: 95 });
  const transparent = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 40;
    canvas.getContext("2d")!.fillRect(0, 0, 20, 20);
    return canvas.toDataURL("image/png").split(",")[1]!;
  });
  const folder = testFolder(info, "danadas", {
    "a-entera.jpg": photo,
    "b-cortada.jpg": photo.subarray(0, Math.floor(photo.length * 0.6)),
    "c-casi-entera.jpg": photo.subarray(0, Math.floor(photo.length * 0.985)),
    // Es un PNG con transparencia: no está dañado aunque se llame .jpg.
    "d-es-png.jpg": Buffer.from(transparent, "base64"),
    "e-rota.jpg": photo.subarray(0, 300),
  });
  const url = explorerUrl(await shareId(), folder.path);
  const viewer = page.getByRole("dialog");
  const damaged = viewer.getByText(/Esta foto está dañada/);
  const show = async (name: string) => {
    await page.goto(`${url}?ver=${name}`);
    await expect(viewer.getByText("Cargando imagen…")).toHaveCount(0);
  };

  for (const name of ["b-cortada.jpg", "c-casi-entera.jpg"]) {
    await show(name);
    await expect(damaged).toBeVisible();
    await expect(viewer.getByRole("img", { name })).toBeVisible();
  }
  for (const name of ["a-entera.jpg", "d-es-png.jpg"]) {
    await show(name);
    await expect(viewer.getByRole("img", { name })).toBeVisible();
    await page.waitForTimeout(500);
    await expect(damaged).toHaveCount(0);
  }
  await show("e-rota.jpg");
  await expect(viewer.getByRole("alert")).toContainText("No se pudo mostrar la imagen");
});

test("descargar un archivo que otra persona ha borrado avisa y actualiza la lista", async ({ page }, info) => {
  const folder = testFolder(info, "borrado", { "queda.txt": "a\n", "se-va.txt": "b\n" });
  await page.goto(explorerUrl(await shareId(), folder.path));
  await expect(row(page, "se-va.txt")).toBeVisible();
  rmSync(join(folder.dir, "se-va.txt"));
  let downloads = 0;
  page.on("download", () => downloads++);
  await actOn(page, info, "se-va.txt", "Descargar");
  await expect(page.getByText(/Este archivo ya no está/)).toBeVisible();
  await expect(row(page, "se-va.txt")).toHaveCount(0);
  expect(downloads).toBe(0);

  const download = page.waitForEvent("download");
  await actOn(page, info, "queda.txt", "Descargar");
  expect((await download).suggestedFilename()).toBe("queda.txt");
});

test("en una carpeta grande la selección dice de cuántos es", async ({ page }, info) => {
  const folder = testFolder(info, "grande");
  for (let i = 1; i <= 520; i++) writeFileSync(join(folder.dir, `${i}.txt`), "x");
  // Con el recuento más ancho que se ve a diario, la barra no se parte ni desborda.
  await page.route(`**${API}/shares/*/entries?**`, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), total: 10520 } });
  });
  await page.goto(explorerUrl(await shareId(), folder.path));
  await expect(page.getByText("10.520 elementos")).toBeVisible();

  if (isMobile(info)) {
    await actOn(page, info, "1.txt", "Seleccionar");
    await actOn(page, info, "2.txt", "Seleccionar");
    const bar = page.getByRole("region", { name: "Selección" });
    await expect(bar).toContainText("2 de 10.520 seleccionados");
    await page.setViewportSize({ width: 320, height: 640 });
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    const boxes = await bar.getByRole("button").evaluateAll((buttons) =>
      buttons.map((button) => button.getBoundingClientRect().right),
    );
    expect(Math.max(...boxes)).toBeLessThanOrEqual(320);
    return;
  }

  const all = page.getByRole("checkbox", { name: "Seleccionar los archivos cargados" });
  await all.click();
  const group = page.getByRole("group", { name: "Selección" });
  await expect(group).toContainText("500 de 10.520 seleccionados");
  expect(await all.evaluate((box: HTMLInputElement) => [box.checked, box.indeterminate])).toEqual([false, true]);
  const toolbar = page.getByRole("toolbar", { name: "Acciones" });
  for (const width of [640, 700, 768, 900, 1024, 1060, 1100, 1160, 1220, 1280, 1366, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    const [bar, selection] = [await toolbar.boundingBox(), await group.boundingBox()];
    expect(bar!.height, `alto a ${width}`).toBeCloseTo(3 * (await remPx(page)), 0);
    expect(
      await toolbar.evaluate((element) => element.scrollWidth - element.clientWidth),
      `barra a ${width}`,
    ).toBeLessThanOrEqual(0);
    expect(selection!.x, `solape a ${width}`).toBeGreaterThanOrEqual(bar!.x);
    expect(selection!.x + selection!.width, `borde a ${width}`).toBeLessThanOrEqual(bar!.x + bar!.width + 1);
    expect(await overflow(page), `desborde a ${width}`).toBeLessThanOrEqual(0);
  }
  await all.click();
  await expect(group).toHaveCount(0);
});

test("la web llega comprimida a quien lo admite", async ({ page, request }) => {
  await page.goto("/");
  const script = await page.locator('script[type="module"][src]').first().getAttribute("src");
  const plain = await request.get(script!, { headers: { "Accept-Encoding": "identity" } });
  const zipped = await request.get(script!, { headers: { "Accept-Encoding": "gzip" } });
  for (const response of [plain, zipped]) {
    expect(response.headers()["vary"]).toBe("Accept-Encoding");
    expect(response.headers()["content-type"]).toContain("javascript");
  }
  expect(plain.headers()["content-encoding"]).toBeUndefined();
  expect(zipped.headers()["content-encoding"]).toBe("gzip");
  expect(Number(zipped.headers()["content-length"])).toBeLessThan(Number(plain.headers()["content-length"]) / 2);
  expect((await zipped.body()).equals(await plain.body())).toBe(true);
  // La API y los archivos, no.
  const api = await request.get(`${API}/shares`, { headers: { "Accept-Encoding": "gzip" } });
  expect(api.headers()["content-encoding"]).toBeUndefined();
});
