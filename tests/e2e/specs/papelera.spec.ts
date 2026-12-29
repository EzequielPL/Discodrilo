import { expect, test } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { API, actOn, apiAs, explorerUrl, isMobile, row, shareId, testFolder, trashPhoto } from "../support/api";
import { SHARES, authFile } from "../support/entorno";

test.use({ storageState: authFile("editora") });

test("borrar a la papelera y restaurar", async ({ page }, info) => {
  const folder = testFolder(info, "papelera", { "borrame.txt": "contenido\n", "queda.txt": "x\n" });
  const file = "borrame.txt";
  await page.goto(explorerUrl(await shareId(), folder.path));
  await expect(row(page, file)).toBeVisible();

  // Sin preguntar: queda en la papelera y el aviso deja deshacerlo (ADR 0027 §113).
  await actOn(page, info, file, "Eliminar");
  await expect(page.getByText(`«${file}» se movió a la papelera.`)).toBeVisible();
  await expect(row(page, file)).toHaveCount(0);
  expect(existsSync(join(folder.dir, file))).toBe(false);

  await page
    .getByRole("navigation", { name: "Principal" })
    .getByRole("link", { name: "Papelera" })
    .click();
  // Aviso visible de la purga automática (RF-8).
  await expect(page.getByText(/Puedes restaurar lo que elimines durante 30 días/)).toBeVisible();
  const location = `Ubicación original: ${SHARES.documentos}/${folder.path}`;
  const item = page
    .getByRole("list", { name: "Elementos en la papelera" })
    .getByRole("listitem")
    .filter({ hasText: location });
  await expect(item).toBeVisible();
  await expect(item).toContainText(file);
  await expect(item.getByText("Eliminado por editora")).toBeVisible();
  await expect(item.getByText(/Se elimina en (29|30) días/)).toBeVisible();
  // Sin rol de admin no hay borrado definitivo.
  await expect(item.getByRole("button", { name: /Eliminar definitivamente/ })).toHaveCount(0);
  await item.getByRole("button", { name: `Restaurar ${file}` }).click();
  await expect(
    page.getByText(`Se restauró «${file}» en «${SHARES.documentos}/${folder.path}».`),
  ).toBeVisible();
  await expect(item).toHaveCount(0);

  expect(existsSync(join(folder.dir, file))).toBe(true);
  await page.goto(explorerUrl(await shareId(), folder.path));
  await expect(row(page, file)).toBeVisible();
});

test("«Deshacer» devuelve a su sitio lo eliminado, uno o varios", async ({ page }, info) => {
  const names = ["dos.txt", "tres.txt", "uno.txt"];
  const folder = testFolder(info, "deshacer", {
    ...Object.fromEntries(names.map((name) => [name, `${name}\n`])),
    "queda.txt": "x\n",
  });
  const onDisk = () => names.filter((name) => existsSync(join(folder.dir, name)));
  const undo = page.getByRole("button", { name: "Deshacer" });
  await page.goto(explorerUrl(await shareId(), folder.path));
  await expect(row(page, "uno.txt")).toBeVisible();

  await actOn(page, info, "uno.txt", "Eliminar");
  await expect(page.getByText("«uno.txt» se movió a la papelera.")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(row(page, "uno.txt")).toHaveCount(0);
  expect(onDisk()).toEqual(["dos.txt", "tres.txt"]);
  // Un doble clic no lo restaura dos veces.
  await undo.dblclick();
  await expect(page.getByText("Se restauró «uno.txt».")).toBeVisible();
  await expect(undo).toHaveCount(0);
  await expect(page.getByTestId("toasts-assertive")).toBeEmpty();
  await expect(row(page, "uno.txt")).toBeVisible();
  expect(onDisk()).toEqual(names);

  if (isMobile(info)) {
    for (const name of names) await page.getByRole("checkbox", { name: `Seleccionar ${name}` }).tap();
    await page.getByRole("region", { name: "Selección" }).getByRole("button", { name: "Eliminar" }).tap();
  } else {
    await row(page, names[0]).click();
    for (const name of names.slice(1)) await row(page, name).click({ modifiers: ["Control"] });
    await page.keyboard.press("Delete");
  }
  await expect(page.getByText("Se movieron 3 elementos a la papelera.")).toBeVisible();
  expect(onDisk()).toEqual([]);
  await expect(row(page, "queda.txt")).toBeVisible();
  await undo.click();
  await expect(page.getByText("Se restauraron 3 elementos.")).toBeVisible();
  for (const name of names) await expect(row(page, name)).toBeVisible();
  for (const name of names) expect(readFileSync(join(folder.dir, name), "utf8")).toBe(`${name}\n`);
});

test.describe("admin", () => {
  test.use({ storageState: authFile("admin") });

  test("borrado definitivo con el botón de icono y confirmación", async ({ page }, info) => {
    // Subcarpeta de la carpeta de la otra prueba: sin carpetas nuevas en la raíz
    // de Documentos (en móvil empujarían `notas.txt` fuera de la lista visible).
    const base = testFolder(info, "papelera");
    const folder = { name: `${base.path}/definitivo`, dir: join(base.dir, "definitivo") };
    mkdirSync(folder.dir, { recursive: true });
    writeFileSync(join(folder.dir, "uno.txt"), "1\n");
    writeFileSync(join(folder.dir, "dos.txt"), "2\n");
    const id = await shareId();
    const { api, csrf } = await apiAs("admin");
    const moved = await api.post(`${API}/shares/${id}/trash`, {
      headers: { "X-CSRF-Token": csrf },
      data: { paths: [`${folder.name}/uno.txt`, `${folder.name}/dos.txt`] },
    });
    expect(moved.ok()).toBe(true);
    await api.dispose();
    await trashPhoto(info);

    // Abre con todas: «Vaciar papelera» las abarca. Se cancela, porque las demás
    // pruebas usan la misma papelera.
    await page.goto("/papelera");
    const filter = page.getByRole("radiogroup", { name: "Filtrar por carpeta" });
    await expect(filter.getByRole("radio", { name: /^Todas/ })).toBeChecked();
    const empty = page.getByRole("button", { name: "Vaciar papelera" });
    await empty.click();
    const emptyAll = page.getByRole("dialog", { name: "Vaciar la papelera de todas las carpetas" });
    await expect(emptyAll.getByText("No se puede deshacer.")).toBeVisible();
    await expect(emptyAll.getByRole("button", { name: "Vaciar todo" })).toBeVisible();
    await emptyAll.getByRole("button", { name: "Cancelar" }).click();
    await expect(emptyAll).toHaveCount(0);
    const chip = filter.locator("label", { hasText: SHARES.documentos });
    if (isMobile(info)) expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await chip.click();
    await expect(filter.getByRole("radio", { name: new RegExp(`^${SHARES.documentos}`) })).toBeChecked();
    await expect(page).toHaveURL(new RegExp(`/papelera\\?share=${id}$`));
    // Con una carpeta elegida, solo la suya.
    await empty.click();
    const emptyOne = page.getByRole("dialog", { name: "Vaciar papelera" });
    await expect(emptyOne).toContainText(`la papelera de «${SHARES.documentos}»`);
    await emptyOne.getByRole("button", { name: "Cancelar" }).click();
    await expect(emptyOne).toHaveCount(0);
    const items = page
      .getByRole("list", { name: "Elementos en la papelera" })
      .getByRole("listitem")
      .filter({ hasText: `Ubicación original: ${SHARES.documentos}/${folder.name}` });
    await expect(items).toHaveCount(2);
    const item = items.filter({ hasText: "uno.txt" });

    // «Restaurar» es la acción visible; el borrado definitivo, un icono con nombre accesible.
    await expect(item.getByRole("button", { name: "Restaurar uno.txt" })).toHaveText("Restaurar");
    const purge = item.getByRole("button", { name: "Eliminar definitivamente «uno.txt»" });
    await expect(purge).toHaveAttribute("title", "Eliminar definitivamente «uno.txt»");
    await expect(purge).toHaveText("");
    // Móvil: ambas acciones en una sola fila y con área táctil de 44 px.
    const restoreBox = (await item.getByRole("button", { name: "Restaurar uno.txt" }).boundingBox())!;
    const purgeBox = (await purge.boundingBox())!;
    expect(Math.abs(restoreBox.y - purgeBox.y)).toBeLessThan(2);
    if (isMobile(info)) {
      expect(restoreBox.height).toBeGreaterThanOrEqual(44);
      expect(purgeBox.height).toBeGreaterThanOrEqual(44);
      expect(purgeBox.width).toBeGreaterThanOrEqual(44);
    }

    await purge.click();
    const dialog = page.getByRole("dialog", { name: "Eliminar «uno.txt» definitivamente" });
    await expect(dialog.getByText("No se puede deshacer.")).toBeVisible();
    await dialog.getByRole("button", { name: "Eliminar definitivamente" }).click();
    await expect(page.getByText("«uno.txt» se eliminó definitivamente.")).toBeVisible();
    await expect(items).toHaveCount(1);
  });
});

test("el aviso no tapa las últimas filas ni mueve ninguna (§150)", async ({ page }, info) => {
  test.skip(isMobile(info), "En móvil los avisos salen arriba");
  await page.setViewportSize({ width: 1024, height: 700 });
  const names = Array.from({ length: 30 }, (_, i) => `f ${String(i + 1).padStart(2, "0")}.txt`);
  const folder = testFolder(info, "aviso-filas", Object.fromEntries(names.map((n) => [n, "x\n"])));
  await page.goto(explorerUrl(await shareId(), folder.path));
  await expect(row(page, names[0])).toBeVisible();
  const room = page.getByTestId("hueco-avisos");
  const box = page.locator("div:has(> [data-testid=hueco-avisos])");
  const height = async () => (await room.boundingBox())?.height ?? 0;
  const tops = () =>
    page.locator("[data-index]").evaluateAll((rows) =>
      Object.fromEntries(
        rows.map((node) => [
          node.textContent?.match(/f \d+\.txt/)?.[0] ?? "",
          Math.round(node.getBoundingClientRect().top),
        ]),
      ),
    );
  const toBottom = () => box.evaluate((node) => node.scrollTo(0, node.scrollHeight));
  /** Las filas que siguen a la vista están donde estaban. */
  const same = async (before: Record<string, number>) => {
    for (const [name, top] of Object.entries(await tops())) {
      if (name in before) expect(top, name).toBe(before[name]);
    }
  };
  const last = row(page, names[29]);
  const toast = page.getByRole("button", { name: "Cerrar aviso" });

  // Al salir el aviso, la primera fila se va y la siguiente ocupa su sitio; nada más.
  const start = await tops();
  await actOn(page, info, names[0], "Eliminar");
  await expect(toast).toBeVisible();
  await expect.poll(height).toBeGreaterThan(0);
  expect((await tops())[names[1]]).toBe(start[names[0]]);

  // Bajando del todo, la última fila queda por encima, entera y pulsable.
  await toBottom();
  await expect(last).toBeInViewport({ ratio: 1 });
  const bottom = async (name: string) => {
    const { y, height: h } = (await row(page, name).boundingBox())!;
    return y + h;
  };
  const stack = page.getByTestId("toasts-polite").locator("..");
  await expect.poll(async () => (await stack.boundingBox())!.y - (await bottom(names[29]))).toBeGreaterThanOrEqual(0);

  // Al irse, nada se mueve mientras se siga abajo; al subir, el hueco desaparece.
  const before = await tops();
  await toast.click();
  await expect(toast).toHaveCount(0);
  await same(before);
  expect(await height()).toBeGreaterThan(0);
  await box.evaluate((node) => node.scrollTo(0, 0));
  await expect.poll(height).toBe(0);

  // Con el teclado, la fila enfocada tampoco queda debajo.
  await actOn(page, info, names[1], "Eliminar");
  await expect.poll(height).toBeGreaterThan(0);
  await row(page, names[2]).focus();
  for (let i = 0; i < 9; i += 1) await page.keyboard.press("ArrowDown");
  await expect(row(page, names[11])).toBeFocused();
  expect(await bottom(names[11])).toBeLessThanOrEqual((await stack.boundingBox())!.y + 1);

  // Una lista corta, que no llega al aviso, no se alarga.
  const short = testFolder(info, "aviso-corta", { "a.txt": "x\n", "b.txt": "x\n", "c.txt": "x\n" });
  await page.goto(explorerUrl(await shareId(), short.path));
  await actOn(page, info, "a.txt", "Eliminar");
  await expect(toast).toBeVisible();
  await expect(row(page, "a.txt")).toHaveCount(0);
  expect(await height()).toBe(0);
});
