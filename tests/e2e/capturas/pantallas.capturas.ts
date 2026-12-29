// Capturas del README (ADR 0030 §7) contra el binario real con los datos de
// preparar.ts. Se guardan en docs/screenshots/ (escritorio 1280×800 y un
// teléfono a escala CSS para que los PNG pesen poco).

import { expect, request, test, type Browser, type BrowserContextOptions, type Page } from "@playwright/test";
import { devices } from "@playwright/test";
import { join } from "node:path";
import { API, explorerUrl } from "../support/api";
import { BASE_URL, REPO_ROOT, authFile } from "../support/entorno";
import { CAPTURE_SHARES, DISK, DISK_FOLDER, PHOTOS } from "./preparar";

const OUT = join(REPO_ROOT, "docs", "screenshots");
const ADMIN = { username: "ana", password: "capturas-discodrilo" };
const EDITOR = { username: "pablo", password: "capturas-discodrilo" };
const DESKTOP: BrowserContextOptions = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 };
const PHONE: BrowserContextOptions = { ...devices["Pixel 7"] };

test.describe.configure({ mode: "serial" });

let ids: Record<string, string> = {};

async function login(username: string, password: string) {
  const ctx = await request.newContext({ baseURL: BASE_URL });
  const res = await ctx.post(`${API}/auth/login`, {
    headers: { "X-CSRF-Token": "1" },
    data: { username, password },
  });
  expect(res.ok(), `login ${username}`).toBe(true);
  const me = (await (await ctx.get(`${API}/me`)).json()) as { csrf_token: string };
  return { ctx, headers: { "X-CSRF-Token": me.csrf_token } };
}

test("datos: admin, usuario, tokens MCP y papelera", async () => {
  const setup = await request.newContext({ baseURL: BASE_URL });
  const created = await setup.post(`${API}/setup`, { headers: { "X-CSRF-Token": "1" }, data: ADMIN });
  expect(created.status()).toBe(201);
  await setup.storageState({ path: authFile("admin") });
  await setup.dispose();

  const admin = await login(ADMIN.username, ADMIN.password);
  for (const [mount, path] of [
    ...Object.values(CAPTURE_SHARES).map((mount) => [mount, ""] as const),
    [DISK, ""],
    [DISK, DISK_FOLDER],
  ] as const) {
    const added = await admin.ctx.post(`${API}/admin/shares`, {
      headers: admin.headers,
      data: { mount, path },
    });
    expect(added.status(), `añadir ${mount}`).toBe(201);
  }
  const shares = (await (await admin.ctx.get(`${API}/admin/shares`)).json()) as {
    shares: { id: string; name: string }[];
  };
  ids = Object.fromEntries(shares.shares.map((s) => [s.name, s.id]));

  const user = await admin.ctx.post(`${API}/admin/users`, {
    headers: admin.headers,
    data: {
      ...EDITOR,
      role: "user",
      permissions: [
        { share_id: ids[CAPTURE_SHARES.documentos], level: "edit" },
        { share_id: ids[CAPTURE_SHARES.fotos], level: "edit" },
        { share_id: ids[CAPTURE_SHARES.peliculas], level: "view" },
      ],
    },
  });
  expect(user.status()).toBe(201);

  // Dos tokens MCP; el primero se usa una vez para que tenga «último uso».
  const tokens: string[] = [];
  for (const name of ["Claude Desktop", "Claude Code (portátil)"]) {
    const res = await admin.ctx.post(`${API}/me/tokens`, { headers: admin.headers, data: { name } });
    expect(res.status()).toBe(201);
    tokens.push(((await res.json()) as { token: string }).token);
  }
  await fetch(`${BASE_URL}/mcp`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${tokens[0]}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2025-06-18",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  }).catch(() => undefined);

  // Papelera de Documentos: lo borra Pablo (y una carpeta, Ana).
  const pablo = await login(EDITOR.username, EDITOR.password);
  const trash = `${API}/shares/${ids[CAPTURE_SHARES.documentos]}/trash`;
  for (const [who, path] of [
    [admin, "Facturas 2024"],
    [pablo, "Captura de pantalla 2026-03-14.png"],
    [pablo, "Borrador presupuesto antiguo.xlsx"],
  ] as const) {
    const res = await who.ctx.post(trash, { headers: who.headers, data: { paths: [path] } });
    expect(res.ok()).toBe(true);
    expect(((await res.json()) as { results: { ok: boolean }[] }).results[0]?.ok).toBe(true);
  }
  await pablo.ctx.dispose();
  await admin.ctx.dispose();
});

/**
 * «Disco E» como disco (sin dispositivos montados de verdad, el servidor solo ve
 * carpetas) y con un espacio verosímil y siempre igual, en lugar del disco donde se
 * hacen las capturas. Sin `added`, como en el primer arranque: nada añadido todavía.
 */
async function mockDisks(page: Page, added = true) {
  const GB = 1024 ** 3;
  const space: Record<string, [total: number, free: number]> = {
    [DISK]: [1863 * GB, 742 * GB],
    [CAPTURE_SHARES.documentos]: [233 * GB, 58 * GB],
    [CAPTURE_SHARES.fotos]: [931 * GB, 610 * GB],
    [CAPTURE_SHARES.peliculas]: [3726 * GB, 890 * GB],
  };
  type Item = { name: string; mount: string; path: string };
  const patch = (path: string, key: string, change: (item: Item) => object) =>
    page.route(`**/api/v1${path}`, async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      const response = await route.fetch();
      const items = ((await response.json()) as Record<string, Item[]>)[key]!;
      await route.fulfill({
        response,
        json: { [key]: items.map((item) => ({ ...item, ...change(item) })) },
      });
    });
  const low = (free: number, total: number) => free < 50 * 1024 ** 3 && free < total / 10;
  const place = (whole: boolean, inside: boolean) => ({
    kind: whole ? "disk" : "folder",
    disk: inside ? DISK : null,
  });
  await patch("/shares", "shares", ({ name }) => {
    const [total, free] = space[name === DISK_FOLDER ? DISK : name]!;
    return { ...place(name === DISK, name === DISK_FOLDER), total_bytes: total, free_bytes: free, low_space: low(free, total) };
  });
  await patch("/admin/shares", "shares", ({ mount, path }) =>
    place(mount === DISK && path === "", mount === DISK && path !== ""),
  );
  await patch("/admin/disks", "disks", ({ mount }) => {
    const [total, free] = space[mount]!;
    return {
      ...place(mount === DISK, false),
      ...(added ? {} : { shared: false, folders: 0 }),
      total_bytes: total,
      used_bytes: total - free,
      free_bytes: free,
      low_space: low(free, total),
    };
  });
}

async function open(
  browser: Browser,
  options: BrowserContextOptions,
  colorScheme: "light" | "dark",
): Promise<Page> {
  const context = await browser.newContext({
    ...options,
    colorScheme,
    storageState: authFile("admin"),
    locale: "es-ES",
    timezoneId: "Europe/Madrid",
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  await mockDisks(page);
  return page;
}

async function shot(page: Page, file: string) {
  // Sin cursor de texto parpadeando ni foco visible accidental.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(OUT, file), type: "png", scale: "css", animations: "disabled", caret: "hide" });
  await page.context().close();
}

test("inicio (claro)", async ({ browser }) => {
  const page = await open(browser, DESKTOP, "light");
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Inicio", level: 1 })).toBeVisible();
  await expect(page.getByRole("list", { name: "Discos compartidos" }).getByTestId("barra-disco")).toBeVisible();
  await expect(page.getByRole("list", { name: "Carpetas compartidas" }).getByText(CAPTURE_SHARES.peliculas)).toBeVisible();
  await shot(page, "inicio-claro.png");
});

test("explorador (oscuro)", async ({ browser }) => {
  const page = await open(browser, DESKTOP, "dark");
  await page.goto(explorerUrl(ids[CAPTURE_SHARES.documentos]!));
  await expect(page.getByText("Contrato de alquiler.pdf")).toBeVisible();
  await page.getByRole("grid").getByRole("row").filter({ hasText: "Contrato de alquiler.pdf" }).click();
  await shot(page, "explorador-oscuro.png");
});

test("subidas (claro)", async ({ browser }) => {
  const page = await open(browser, DESKTOP, "light");
  // Con `hold` activo (subida grande) pasa el primer trozo y se retiene el
  // resto sin responder: la subida queda «en curso».
  let hold = false;
  let patches = 0;
  await page.route("**/api/v1/uploads/**", async (route) => {
    if (hold && route.request().method() === "PATCH") {
      patches += 1;
      if (patches > 1) return;
      // El panel limita el progreso a un aviso cada 250 ms: con esta espera, el
      // progreso al terminar el primer trozo (8 MiB) no se descarta.
      await new Promise((resolve) => setTimeout(resolve, 600));
    }
    await route.continue();
  });

  await page.goto(explorerUrl(ids[CAPTURE_SHARES.documentos]!, "Viajes"));
  await expect(page.getByText("Reserva hotel Sevilla.pdf")).toBeVisible();
  const input = page.getByTestId("subir-archivos");
  await input.setInputFiles({
    name: "Billetes tren Madrid-Sevilla.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.alloc(240_000, 1),
  });
  const panel = page.getByRole("region", { name: "Subidas" });
  await expect(panel.getByText("Completada", { exact: true }).first()).toBeVisible();
  hold = true;
  await input.setInputFiles({
    name: "Fotos del viaje a Sevilla.zip",
    mimeType: "application/zip",
    buffer: Buffer.alloc(20 * 1024 * 1024, 7),
  });
  await expect(panel.getByText("Fotos del viaje a Sevilla.zip")).toBeVisible();
  await expect.poll(() => patches, { timeout: 20_000 }).toBeGreaterThan(1);
  await page.waitForTimeout(1500);
  await shot(page, "subidas-claro.png");
});

test("visor (oscuro)", async ({ browser }) => {
  const page = await open(browser, DESKTOP, "dark");
  const photo = PHOTOS[0]!.name;
  await page.goto(`${explorerUrl(ids[CAPTURE_SHARES.fotos]!)}?ver=${encodeURIComponent(photo)}`);
  const viewer = page.getByRole("dialog");
  await expect(viewer).toBeVisible();
  await expect(viewer.locator("img")).toBeVisible();
  await expect.poll(() => viewer.locator("img").evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBeGreaterThan(0);
  await shot(page, "visor-oscuro.png");
});

test("papelera (claro)", async ({ browser }) => {
  const page = await open(browser, DESKTOP, "light");
  await page.goto(`/papelera?share=${ids[CAPTURE_SHARES.documentos]}`);
  await expect(page.getByRole("list", { name: "Elementos en la papelera" }).getByRole("listitem")).toHaveCount(3);
  await shot(page, "papelera-claro.png");
});

test("mi cuenta con tokens MCP (oscuro)", async ({ browser }) => {
  const page = await open(browser, DESKTOP, "dark");
  await page.goto("/cuenta");
  const tokens = page.getByRole("list", { name: "Tokens MCP" });
  await expect(tokens.getByRole("listitem")).toHaveCount(2);
  await tokens.evaluate((list) => list.scrollIntoView({ block: "end" }));
  await shot(page, "cuenta-oscuro.png");
});

test("móvil: explorador (claro)", async ({ browser }) => {
  const page = await open(browser, PHONE, "light");
  await page.goto(explorerUrl(ids[CAPTURE_SHARES.fotos]!));
  await expect(page.getByText(PHOTOS[0]!.name)).toBeVisible();
  await shot(page, "movil-explorador-claro.png");
});

test("ajustes: carpetas y discos (claro)", async ({ browser }) => {
  const page = await open(browser, DESKTOP, "light");
  await page.goto("/admin/ajustes");
  await expect(page.getByText(`${DISK} › ${DISK_FOLDER}`)).toBeVisible();
  await expect(page.getByRole("list", { name: "Discos montados" })).toBeVisible();
  await shot(page, "ajustes-claro.png");
});

test("ajustes: añadir carpeta (oscuro)", async ({ browser }) => {
  const page = await open(browser, DESKTOP, "dark");
  await page.goto("/admin/ajustes");
  await page.getByRole("button", { name: "Añadir carpeta" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: new RegExp(DISK) }).click();
  await expect(dialog.getByText("Vídeos")).toBeVisible();
  await shot(page, "anadir-carpeta-oscuro.png");
});

test("bienvenida: elegir carpetas (claro)", async ({ browser }) => {
  const page = await open(browser, DESKTOP, "light");
  await mockDisks(page, false);
  await page.goto("/bienvenida/carpetas");
  await expect(page.getByRole("list", { name: "Discos" }).getByText(DISK)).toBeVisible();
  await shot(page, "bienvenida-carpetas-claro.png");
});
