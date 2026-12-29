import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { API, apiAs, explorerUrl, isMobile, logout, row, shareId, testFolder } from "../support/api";
import { expectNoSeriousViolations } from "../support/axe";
import { authFile, BASE_URL, SHARES, USERS } from "../support/entorno";

test.use({ storageState: authFile("editora") });

function panel(page: Page) {
  return page.getByRole("region", { name: "Subidas" });
}

test("subida con conflicto: compara los dos archivos y guarda ambos", async ({
  page,
}, info) => {
  const folder = testFolder(info, "subida-conflicto", { "informe.txt": "versión original\n" });
  await page.goto(explorerUrl(await shareId(), folder.path));
  await expect(row(page, "informe.txt")).toBeVisible();

  await page.getByTestId("subir-archivos").setInputFiles({
    name: "informe.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("versión nueva\n"),
  });
  const dialog = page.getByRole("dialog", { name: "Ya existe «informe.txt»" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Guardar los dos" })).toBeFocused();
  // El tamaño de cada uno, el que ya está lo dice el servidor (ADR 0027 §116).
  await expect(dialog.getByRole("definition")).toHaveText([/^18\sB · /, /^15\sB · /]);
  await expect(dialog.getByRole("term")).toHaveText([`Ya está en «${folder.path}»`, "El que subes"]);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await expectNoSeriousViolations(page, `conflicto (${colorScheme})`);
  }
  await dialog.getByRole("button", { name: "Guardar los dos" }).click();
  await expect(dialog).toBeHidden();

  await expect(panel(page).getByText("Completada · subida como «informe (1).txt»")).toBeVisible();
  await expect(row(page, "informe (1).txt")).toBeVisible();
  // El original no se toca.
  expect(readFileSync(join(folder.dir, "informe.txt"), "utf8")).toBe("versión original\n");
  expect(readFileSync(join(folder.dir, "informe (1).txt"), "utf8")).toBe("versión nueva\n");
});

test("las subidas continúan al navegar entre pantallas", async ({ page }, info) => {
  const folder = testFolder(info, "subida-navegando");
  // El PATCH de tus queda retenido hasta que la prueba lo suelta: la subida sigue
  // «en curso» mientras se navega a la Papelera y se vuelve.
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let patched = false;
  await page.route("**/api/v1/uploads/**", async (route) => {
    if (route.request().method() === "PATCH") {
      patched = true;
      await gate;
    }
    await route.continue();
  });

  await page.goto(explorerUrl(await shareId(), folder.path));
  await expect(page.getByText("Esta carpeta está vacía")).toBeVisible();
  const size = 2 * 1024 * 1024;
  await page.getByTestId("subir-archivos").setInputFiles({
    name: "grande.bin",
    mimeType: "application/octet-stream",
    buffer: Buffer.alloc(size, 7),
  });
  await expect(panel(page).getByText("grande.bin")).toBeVisible();
  await expect.poll(() => patched).toBe(true);

  const nav = page.getByRole("navigation", { name: "Principal" });
  await expect(nav.getByRole("link", { name: /Transferencias.*1 activa/ })).toBeVisible();
  // El contador (con texto sr-only) no ensancha la página en el teléfono.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()!.width,
  );
  await nav.getByRole("link", { name: "Papelera" }).click();
  await expect(page.getByRole("heading", { name: "Papelera", level: 1 })).toBeVisible();
  await expect(panel(page).getByText("grande.bin")).toBeVisible();
  await expect(panel(page).getByText("Completada", { exact: true })).toHaveCount(0);

  // Oculto queda el cocodrilo, también al navegar; al pulsarlo vuelve el panel (§95).
  await panel(page).getByRole("button", { name: "Ocultar el panel de subidas" }).click();
  await expect(panel(page).getByText("grande.bin")).toHaveCount(0);
  await nav.getByRole("link", { name: "Inicio" }).click();
  await panel(page).getByRole("button", { name: "Mostrar el panel de subidas" }).click();
  await expect(panel(page).getByText("grande.bin")).toBeVisible();

  // Cerrado, la subida sigue: en el contador y en su página, que no repite el panel (§91).
  await panel(page).getByRole("button", { name: "Cerrar el panel de subidas" }).click();
  await expect(panel(page)).toHaveCount(0);
  await nav.getByRole("link", { name: /Transferencias.*1 activa/ }).click();
  await expect(page.getByRole("heading", { name: "Transferencias", level: 1 })).toBeVisible();
  const current = page.getByRole("list", { name: "Subidas en curso" });
  await expect(current.getByText("grande.bin")).toBeVisible();
  await expect(panel(page)).toHaveCount(0);

  release();
  await expect(page.getByText("No hay subidas en curso.")).toBeVisible({ timeout: 30_000 });
  const past = page.getByRole("list", { name: "Historial de subidas" }).getByRole("listitem");
  const entry = past.filter({ hasText: folder.name });
  await expect(entry).toContainText("grande.bin");
  await expect(entry).toContainText("Completada");
  // El historial lo guarda el servidor: sigue tras recargar.
  await page.reload();
  await expect(entry).toContainText("grande.bin");
  await entry.getByRole("link").click();
  // El título es la carpeta actual (la de la prueba).
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(folder.name);
  await expect(row(page, "grande.bin")).toBeVisible();
  expect(existsSync(join(folder.dir, "grande.bin"))).toBe(true);
  expect(readFileSync(join(folder.dir, "grande.bin")).length).toBe(size);
});

test("historial: también las canceladas, cada usuario ve el suyo y se puede borrar", async ({
  browser,
}, info) => {
  const folder = testFolder(info, "subida-historial");
  const share = await shareId();
  // Cuenta propia: borrar el historial de «editora» afectaría a las demás pruebas.
  const username = `historial-${isMobile(info) ? "movil" : "escritorio"}-${info.retry}`;
  const password = "historial-e2e-clave";
  const { api, csrf } = await apiAs("admin");
  const created = await api.post(`${API}/admin/users`, {
    headers: { "X-CSRF-Token": csrf },
    data: { username, password, role: "user", permissions: [{ share_id: share, level: "edit" }] },
  });
  expect(created.status()).toBe(201);
  await api.dispose();
  const context = await browser.newContext({
    ...info.project.use,
    baseURL: BASE_URL,
    storageState: { cookies: [], origins: [] },
  });
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("Usuario").fill(username);
  await page.getByLabel("Contraseña", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Inicio" })).toBeVisible();

  await page.goto("/transferencias");
  // Nada de lo que han subido otras cuentas.
  await expect(page.getByText("Todavía no hay subidas en el historial")).toBeVisible();

  // El PATCH no llega nunca: la subida existe en el servidor y se cancela a medias.
  let held = false;
  await page.route("**/api/v1/uploads/**", async (route) => {
    if (route.request().method() === "PATCH") held = true;
    else await route.continue();
  });
  await page.goto(explorerUrl(share, folder.path));
  await expect(page.getByText("Esta carpeta está vacía")).toBeVisible();
  await page.getByTestId("subir-archivos").setInputFiles({
    name: "cancelada.bin",
    mimeType: "application/octet-stream",
    buffer: Buffer.alloc(1024, 1),
  });
  await expect.poll(() => held).toBe(true);
  await page
    .getByRole("navigation", { name: "Principal" })
    .getByRole("link", { name: /Transferencias/ })
    .click();
  await page.getByRole("button", { name: "Cancelar cancelada.bin" }).click();
  const past = page.getByRole("list", { name: "Historial de subidas" });
  await expect(past.getByRole("listitem")).toHaveCount(1);
  await expect(past).toContainText("cancelada.bin");
  await expect(past).toContainText("Cancelada");
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await expectNoSeriousViolations(page, `transferencias (${colorScheme})`);
  }

  await page.getByRole("button", { name: "Borrar historial" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Borrar historial" }).click();
  await expect(page.getByText("Todavía no hay subidas en el historial")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Todavía no hay subidas en el historial")).toBeVisible();
  await context.close();
});

test("cancelar con una parte ya subida pregunta antes", async ({ page }, info) => {
  const folder = testFolder(info, "subida-cancelar");
  // Llega el primer trozo de 8 MiB; el segundo se queda esperando.
  let patches = 0;
  await page.route("**/api/v1/uploads/**", async (route) => {
    if (route.request().method() !== "PATCH" || ++patches === 1) await route.continue();
  });
  await page.goto(explorerUrl(await shareId(), folder.path));
  await expect(page.getByText("Esta carpeta está vacía")).toBeVisible();
  await page.getByTestId("subir-archivos").setInputFiles({
    name: "video.bin",
    mimeType: "application/octet-stream",
    buffer: Buffer.alloc(12 * 1024 * 1024, 1),
  });
  await expect.poll(() => patches).toBe(2);

  const cancel = panel(page).getByRole("button", { name: "Cancelar video.bin" });
  const dialog = page.getByRole("dialog", { name: "Cancelar subida" });
  await cancel.click();
  await expect(dialog).toContainText("Se eliminará del servidor lo que ya se ha subido de «video.bin»");
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await expectNoSeriousViolations(page, `cancelar subida (${colorScheme})`);
  }
  // «Volver» no la toca (ADR 0027 §124).
  await dialog.getByRole("button", { name: "Volver" }).click();
  await expect(dialog).toHaveCount(0);
  await cancel.click();
  await dialog.getByRole("button", { name: "Cancelar subida" }).click();
  await expect(cancel).toHaveCount(0);
  expect(existsSync(join(folder.dir, "video.bin"))).toBe(false);
});

test("un 502 del proxy a mitad de subida la reanuda, sin crear otra", async ({ page }, info) => {
  const folder = testFolder(info, "subida-502");
  const answers: string[] = [];
  // Reinicio del proxy: se pierden el segundo trozo y la primera consulta del offset.
  let patches = 0;
  let heads = 0;
  await page.route("**/api/v1/uploads**", async (route) => {
    const method = route.request().method();
    if ((method === "PATCH" && ++patches === 2) || (method === "HEAD" && ++heads === 1)) {
      answers.push(`${method} 502`);
      return route.fulfill({ status: 502, body: "Bad Gateway" });
    }
    const response = await route.fetch();
    if (method !== "GET") answers.push(`${method} ${response.status()}`);
    return route.fulfill({ response });
  });
  await page.goto(explorerUrl(await shareId(), folder.path));
  await expect(page.getByText("Esta carpeta está vacía")).toBeVisible();
  // Tres trozos de 8 MiB como mucho, con contenido que delataría un trozo repetido.
  const content = Buffer.alloc(20 * 1024 * 1024);
  for (let offset = 0; offset < content.length; offset += 4) content.writeUInt32LE(offset, offset);
  await page.getByTestId("subir-archivos").setInputFiles({
    name: "video.bin",
    mimeType: "application/octet-stream",
    buffer: content,
  });
  await expect(panel(page).getByText("Completada", { exact: true })).toBeVisible({ timeout: 60_000 });
  expect(answers).toContain("PATCH 502");
  expect(answers).toContain("HEAD 502");
  expect(answers.filter((answer) => answer === "POST 201")).toHaveLength(1);
  expect(readFileSync(join(folder.dir, "video.bin")).equals(content)).toBe(true);
});

test("un conflicto sin decidir se puede resolver tras recargar", async ({ page }, info) => {
  const folder = testFolder(info, "conflicto-recarga");
  const file = join(folder.dir, "nuevo.txt");
  // El archivo se elige del disco: su fecha de modificación forma parte de la huella.
  const source = info.outputPath("nuevo.txt");
  mkdirSync(dirname(source), { recursive: true });
  writeFileSync(source, "desde el navegador\n");
  // Otro crea el mismo nombre mientras se transfiere.
  await page.route("**/api/v1/uploads/**", async (route) => {
    if (route.request().method() === "PATCH") writeFileSync(file, "de otro\n");
    await route.continue();
  });
  const url = explorerUrl(await shareId(), folder.path);
  await page.goto(url);
  await expect(page.getByText("Esta carpeta está vacía")).toBeVisible();
  await page.getByTestId("subir-archivos").setInputFiles(source);
  await expect(panel(page).getByText(/^Conflicto pendiente/)).toBeVisible();

  await page.reload();
  await expect(row(page, "nuevo.txt")).toBeVisible();
  await expect(panel(page)).toHaveCount(0);
  await page.getByTestId("subir-archivos").setInputFiles(source);
  // Según el plan se pregunta antes (existe) o al reanudar (conflicto pendiente).
  await page.getByRole("button", { name: /^Reemplazar/ }).click();
  await expect(panel(page).getByText("Completada", { exact: true })).toBeVisible();
  expect(readFileSync(file, "utf8")).toBe("desde el navegador\n");
});

/** Filas de «A medias» de la carpeta de la prueba: la cuenta se comparte con las demás. */
function halfway(page: Page, folder: string) {
  return page
    .getByRole("list", { name: "Subidas a medias" })
    .getByRole("listitem")
    .filter({ hasText: folder });
}

/** Archivo de tres trozos cuyo contenido delataría uno repetido o perdido. */
function bigFile(info: TestInfo, name: string) {
  const content = Buffer.alloc(20 * 1024 * 1024);
  for (let offset = 0; offset < content.length; offset += 4) content.writeUInt32LE(offset, offset);
  const path = info.outputPath(name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  return { path, content };
}

/** Sube el primer trozo y retiene el segundo, que no llega nunca. */
async function uploadHalf(page: Page, url: string, path: string) {
  let patches = 0;
  await page.route("**/api/v1/uploads/**", async (route) => {
    if (route.request().method() !== "PATCH" || ++patches < 2) await route.continue();
  });
  await page.goto(url);
  await expect(page.getByText("Esta carpeta está vacía")).toBeVisible();
  await page.getByTestId("subir-archivos").setInputFiles(path);
  await expect.poll(() => patches, { timeout: 30_000 }).toBe(2);
}

test("tras recargar, la subida cortada sigue desde «Transferencias» (ADR 0027 §108)", async ({
  page,
}, info) => {
  const folder = testFolder(info, "a-medias-recarga");
  const { path, content } = bigFile(info, "video.bin");
  await uploadHalf(page, explorerUrl(await shareId(), folder.path), path);
  let created = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/uploads")) created += 1;
  });

  await page.goto("/transferencias");
  // Después de salir de la página: antes, el trozo retenido llegaría al servidor.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  const item = halfway(page, folder.name);
  await expect(item).toContainText("8 MB de 20 MB · Se guarda hasta el", { timeout: 15_000 });

  const choose = item.getByRole("button", { name: "Elegir el archivo para seguir video.bin" });
  const picker = page.waitForEvent("filechooser");
  await choose.click();
  await (await picker).setFiles({
    name: "video.bin",
    mimeType: "application/octet-stream",
    buffer: Buffer.alloc(1024, 1),
  });
  await expect(item.getByRole("alert")).toContainText("ocupa 1 KB y el que empezaste a subir, 20 MB");
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await expectNoSeriousViolations(page, `a medias (${colorScheme})`);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()!.width,
  );

  // El mismo archivo: sigue sin preguntar y no se crea otra subida.
  const again = page.waitForEvent("filechooser");
  await choose.click();
  await (await again).setFiles(path);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const past = page.getByRole("list", { name: "Historial de subidas" }).getByRole("listitem");
  await expect(past.filter({ hasText: folder.name })).toContainText("Completada", {
    timeout: 30_000,
  });
  await expect(item).toHaveCount(0);
  expect(created).toBe(0);
  expect(readFileSync(join(folder.dir, "video.bin")).equals(content)).toBe(true);
});

test("desde otro navegador: el rechazo lleva a «Transferencias», donde se sigue o se cancela", async ({
  page,
  browser,
}, info) => {
  const { path, content } = bigFile(info, "video.bin");
  const id = await shareId();
  const other = await browser.newContext({
    ...info.project.use,
    baseURL: BASE_URL,
    storageState: authFile("editora"),
  });
  for (const action of ["seguir", "cancelar"] as const) {
    const folder = testFolder(info, `a-medias-${action}`);
    const first = await other.newPage();
    await uploadHalf(first, explorerUrl(id, folder.path), path);
    await first.close();

    await page.goto(explorerUrl(id, folder.path));
    await expect(page.getByText("Esta carpeta está vacía")).toBeVisible();
    await page.getByTestId("subir-archivos").setInputFiles(path);
    const review = page.getByRole("dialog", { name: "Revisar la subida" });
    await expect(review).toContainText("Ya hay una subida en curso hacia este destino");
    await review.getByRole("link", { name: "Transferencias" }).click();
    await expect(review).toHaveCount(0);
    const item = halfway(page, folder.name);
    await expect(item).toContainText("8 MB de 20 MB", { timeout: 15_000 });

    if (action === "seguir") {
      const picker = page.waitForEvent("filechooser");
      await item.getByRole("button", { name: /^Elegir el archivo/ }).click();
      await (await picker).setFiles(path);
      const past = page.getByRole("list", { name: "Historial de subidas" }).getByRole("listitem");
      await expect(past.filter({ hasText: folder.name })).toContainText("Completada", {
        timeout: 30_000,
      });
      expect(readFileSync(join(folder.dir, "video.bin")).equals(content)).toBe(true);
      continue;
    }
    await item.getByRole("button", { name: "Cancelar video.bin" }).click();
    const dialog = page.getByRole("dialog", { name: "Cancelar subida" });
    await expect(dialog.getByRole("button", { name: "Volver" })).toBeFocused();
    await dialog.getByRole("button", { name: "Cancelar subida" }).click();
    await expect(page.getByText("Subida cancelada.")).toBeVisible();
    await expect(item).toHaveCount(0);
    // El destino queda libre.
    await page.goto(explorerUrl(id, folder.path));
    await expect(page.getByText("Esta carpeta está vacía")).toBeVisible();
    await page.getByTestId("subir-archivos").setInputFiles(path);
    await expect(row(page, "video.bin")).toBeVisible({ timeout: 30_000 });
  }
  await other.close();
});

test("un conflicto pendiente se decide desde «Transferencias» sin elegir el archivo", async ({
  page,
}, info) => {
  const folder = testFolder(info, "a-medias-conflicto");
  const file = join(folder.dir, "nuevo.txt");
  await page.route("**/api/v1/uploads/**", async (route) => {
    if (route.request().method() === "PATCH") writeFileSync(file, "de otro\n");
    await route.continue();
  });
  await page.goto(explorerUrl(await shareId(), folder.path));
  await expect(page.getByText("Esta carpeta está vacía")).toBeVisible();
  await page.getByTestId("subir-archivos").setInputFiles({
    name: "nuevo.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("desde el navegador\n"),
  });
  await expect(panel(page).getByText(/^Conflicto pendiente/)).toBeVisible();

  await page.goto("/transferencias");
  const item = halfway(page, folder.name);
  await expect(item).toContainText("Ya existe un archivo con ese nombre");
  await item.getByRole("button", { name: "Reemplazar nuevo.txt" }).click();
  await expect(item).toHaveCount(0);
  await expect.poll(() => readFileSync(file, "utf8")).toBe("desde el navegador\n");
});

test("cerrar sesión cancela la subida a medias y libera el destino", async ({ page, browser }, info) => {
  test.skip(info.project.name === "móvil", "El flujo es el mismo; basta con escritorio.");
  const folder = testFolder(info, "subida-salir");
  // Sesión propia: cerrar la guardada dejaría sin sesión a las demás pruebas.
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const own = await context.newPage();
  await own.goto("/login");
  await own.getByLabel("Usuario").fill(USERS.editora.username);
  await own.getByLabel("Contraseña", { exact: true }).fill(USERS.editora.password);
  await own.getByRole("button", { name: "Entrar" }).click();
  await expect(own.getByRole("heading", { level: 1, name: "Inicio" })).toBeVisible();
  let held = false;
  await own.route("**/api/v1/uploads/**", async (route) => {
    // El PATCH no llega nunca: la subida queda a medias.
    if (route.request().method() === "PATCH") held = true;
    else await route.continue();
  });
  const id = await shareId();
  await own.goto(explorerUrl(id, folder.path));
  await expect(own.getByText("Esta carpeta está vacía")).toBeVisible();
  await own.getByTestId("subir-archivos").setInputFiles({
    name: "medias.bin",
    mimeType: "application/octet-stream",
    buffer: Buffer.alloc(1024, 1),
  });
  await expect.poll(() => held).toBe(true);
  // Se avisa de lo que se pierde (ADR 0027 §144); quedarse no cancela nada.
  const leave = own.getByRole("dialog", { name: "¿Cerrar sesión?" });
  await logout(own);
  await expect(leave).toContainText("Hay subidas sin terminar.");
  for (const colorScheme of ["light", "dark"] as const) {
    await own.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await expectNoSeriousViolations(own, `cerrar sesión con subidas (${colorScheme})`);
  }
  await leave.getByRole("button", { name: "Seguir aquí" }).click();
  await expect(leave).toBeHidden();
  await expect(panel(own).getByText("medias.bin")).toBeVisible();
  await logout(own);
  await leave.getByRole("button", { name: "Cancelar subidas y salir" }).click();
  await expect(own).toHaveURL(/\/login/);
  await context.close();

  // Otra sesión puede subir ya al mismo destino.
  await page.goto(explorerUrl(id, folder.path));
  const plan = await page.evaluate(
    async ([url, path]) => {
      const me = (await (await fetch("/api/v1/me")).json()) as { csrf_token: string };
      const response = await fetch(url!, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": me.csrf_token },
        body: JSON.stringify({ files: [{ path, size: 1024 }] }),
      });
      return (await response.json()) as { files: { status: string }[] };
    },
    [`${API}/shares/${id}/upload-plan`, `${folder.path}/medias.bin`],
  );
  expect(plan.files[0]?.status).toBe("ok");
});

/**
 * Arrastra y suelta un archivo real del disco en el centro de la ventana con el
 * protocolo de Chromium (`Input.dispatchDragEvent`): a diferencia de un
 * `DragEvent` sintético, el navegador decide de verdad (efecto, si hay `drop`…).
 * Devuelve lo que vio un manejador en `window` registrado después de los de la
 * app: si `dragover` quedó cancelado, con qué efecto, y si llegó el `drop`.
 */
interface DropLog {
  /** `defaultPrevented` de cada `dragover`. */
  over: boolean[];
  /** `dropEffect` de cada `dragover`. */
  effect: string[];
  drop: boolean;
}

async function dropRealFile(page: Page, file: string): Promise<DropLog> {
  await page.evaluate(() => {
    const log: DropLog = { over: [], effect: [], drop: false };
    (window as unknown as { __soltar: DropLog }).__soltar = log;
    addEventListener("dragover", (event) => {
      log.over.push(event.defaultPrevented);
      log.effect.push(event.dataTransfer?.dropEffect ?? "");
    });
    addEventListener("drop", () => (log.drop = true));
  });
  const size = page.viewportSize()!;
  const point = { x: Math.round(size.width / 2), y: Math.round(size.height / 2) };
  const cdp = await page.context().newCDPSession(page);
  const data = { items: [], files: [file], dragOperationsMask: 1 };
  for (const type of ["dragEnter", "dragOver", "drop"] as const) {
    await cdp.send("Input.dispatchDragEvent", { type, ...point, data });
  }
  await cdp.detach();
  return page.evaluate(() => (window as unknown as { __soltar: DropLog }).__soltar);
}

/**
 * Registra las peticiones de subida (plan y tus) que haga la página. Los `GET` solo leen:
 * el menú mira si hay algo en «Transferencias» (§149).
 */
function uploadRequests(page: Page) {
  const seen: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "GET" || !/\/upload-plan|\/uploads/.test(request.url())) return;
    seen.push(`${request.method()} ${request.url()}`);
  });
  return seen;
}

/** Archivo del sistema para soltar, en la carpeta de resultados de la prueba. */
function localFile(info: TestInfo, name: string) {
  const path = info.outputPath(name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "soltado\n");
  return path;
}

test.describe("soltar archivos sin permiso de editar (ADR 0027 §54)", () => {
  test.use({ storageState: authFile("lector") });

  test("con «ver» no hay overlay, no se sube nada y no se sale de la app", async ({ page }, info) => {
    const uploads = uploadRequests(page);
    const url = explorerUrl(await shareId());
    await page.goto(url);
    const grid = page.getByRole("grid", { name: `Carpetas de ${SHARES.documentos}` });
    await expect(grid.getByRole("row").nth(1)).toBeVisible();
    const log = await dropRealFile(page, localFile(info, "soltado.txt"));
    // Cancelado (el navegador no abre el archivo) con el efecto «none»: el cursor
    // indica que no se puede soltar y el `drop` ni siquiera llega.
    expect(log.drop).toBe(false);
    expect(log.over.length).toBeGreaterThan(0);
    expect(log.over).not.toContain(false);
    expect(log.effect).not.toContain("copy");
    expect(log.effect).toContain("none");
    await expect(page.getByTestId("overlay-arrastre")).toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe(url);
    await expect(grid).toBeVisible();
    expect(uploads).toEqual([]);
  });

  test("tampoco fuera del explorador (Inicio)", async ({ page }, info) => {
    const uploads = uploadRequests(page);
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: "Inicio" })).toBeVisible();
    const log = await dropRealFile(page, localFile(info, "soltado.txt"));
    expect(log.drop).toBe(false);
    expect(log.over.length).toBeGreaterThan(0);
    expect(log.over).not.toContain(false);
    expect(new URL(page.url()).pathname).toBe("/");
    expect(uploads).toEqual([]);
  });
});

test("con «editar», soltar un archivo sigue subiéndolo", async ({ page }, info) => {
  const folder = testFolder(info, "soltar-editar", { "a.txt": "a\n" });
  await page.goto(explorerUrl(await shareId(), folder.path));
  await expect(row(page, "a.txt")).toBeVisible();
  const log = await dropRealFile(page, localFile(info, "soltado.txt"));
  expect(log.drop).toBe(true);
  expect(log.effect).toContain("copy");
  await expect(panel(page).getByText("Completada", { exact: true })).toBeVisible();
  await expect(row(page, "soltado.txt")).toBeVisible();
  expect(readFileSync(join(folder.dir, "soltado.txt"), "utf8")).toBe("soltado\n");
});
