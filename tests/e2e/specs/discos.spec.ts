// Discos enteros (ADR 0034 §11–13). El servidor solo los reconoce con dispositivos
// montados de verdad, que aquí no hay: se simulan sus respuestas, sin guardar nada.

import { expect, test, type Page } from "@playwright/test";
import { API, isMobile } from "../support/api";
import { expectNoSeriousViolations } from "../support/axe";
import { USERS, authFile } from "../support/entorno";

test.use({ storageState: authFile("admin") });

const GB = 1024 ** 3;

/** Lo compartido: dos discos, una carpeta de uno, otra de un disco no compartido y una suelta. */
const PLACES = [
  { id: "disco-d", name: "Disco D", kind: "disk", mount: "Disco D", path: "", disk: null, free: 40 * GB, total: 1000 * GB },
  { id: "disco-e", name: "Disco E", kind: "disk", mount: "Disco E", path: "", disk: null, free: 742 * GB, total: 1863 * GB },
  { id: "trabajo", name: "Trabajo", kind: "folder", mount: "Disco D", path: "Trabajo", disk: "Disco D", free: 40 * GB, total: 1000 * GB },
  { id: "series", name: "Series", kind: "folder", mount: "Disco F", path: "Series", disk: "Disco F", free: 300 * GB, total: 500 * GB },
  { id: "suelta", name: "Suelta", kind: "folder", mount: "Suelta", path: "", disk: null, free: null, total: null },
];

/** La regla del servidor (ADR 0027 §104). */
const isLow = (free: number | null, total: number | null) =>
  free !== null && total !== null && free < 50 * GB && free < total / 10;

const disk = (mount: string, free: number | null, total: number | null, rest = {}) => ({
  mount,
  kind: "disk",
  disk: null,
  read_only: false,
  shared: false,
  folders: 0,
  total_bytes: total,
  used_bytes: free !== null && total !== null ? total - free : null,
  free_bytes: free,
  low_space: isLow(free, total),
  ...rest,
});

const MOUNTS = [
  disk("Disco D", 40 * GB, 1000 * GB, { shared: true, folders: 1 }),
  disk("Disco E", 742 * GB, 1863 * GB, { shared: true }),
  disk("Disco F", 300 * GB, 500 * GB, { folders: 1 }),
  disk("Disco G", null, null, { read_only: true }),
  // Montada aparte, pero de un disco que ya se comparte entero.
  disk("Fotos E", 742 * GB, 1863 * GB, { kind: "folder", disk: "Disco E" }),
  disk("Suelta", null, null, { kind: "folder", shared: true }),
];

async function simulate(page: Page) {
  const shares = PLACES.map(({ id, name, kind, disk, free, total }) => ({
    id,
    name,
    kind,
    access: "edit",
    read_only: false,
    free_bytes: free,
    // De una carpeta, el servidor no da el tamaño del disco.
    total_bytes: kind === "disk" ? total : null,
    low_space: isLow(free, total),
    disk,
    inside: id === "trabajo" ? { share_id: "disco-d", path: "Trabajo" } : null,
  }));
  const admin = PLACES.map(({ id, name, kind, mount, path, disk }) => ({
    id,
    name,
    kind,
    mount,
    path,
    disk,
    contained_in: id === "trabajo" ? ["disco-d"] : [],
    available: true,
    read_only: false,
    last_seen_at: "2026-12-01T10:00:00Z",
  }));
  await page.route("**/api/v1/shares", (route) => route.fulfill({ json: { shares } }));
  await page.route("**/api/v1/admin/shares", (route) =>
    // Nada de lo simulado llega al servidor.
    route.request().method() === "GET" ? route.fulfill({ json: { shares: admin } }) : route.abort(),
  );
  await page.route("**/api/v1/admin/disks", (route) => route.fulfill({ json: { disks: MOUNTS } }));
}

async function expectNoOverflow(page: Page, screen: string) {
  const over = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(over, `${screen} no desborda`).toBeLessThanOrEqual(0);
}

test("Inicio: discos con su barra y carpetas con su disco", async ({ page }) => {
  await simulate(page);
  await page.goto("/");
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { level: 2 })).toHaveText(["Discos", "Carpetas"]);

  const disks = main.getByRole("list", { name: "Discos compartidos" }).getByRole("listitem");
  await expect(disks.getByRole("heading", { level: 3 })).toHaveText(["Disco D", "Disco E"]);
  await expect(disks.locator('[data-icon="disk"]')).toHaveCount(2);
  const [full, roomy] = [disks.nth(0), disks.nth(1)];
  await expect(full).toContainText("40 GB libres de 1000 GB");
  await expect(full.getByText("Casi lleno")).toBeVisible();
  await expect(roomy).toContainText("742 GB libres de 1,8 TB");
  await expect(roomy.getByText("Casi lleno")).toHaveCount(0);
  // El relleno es lo usado: 96 % y 60 %.
  for (const [card, used] of [[full, 0.96], [roomy, 0.602]] as const) {
    const bar = card.getByTestId("barra-disco");
    await expect(bar).toBeVisible();
    const ratio = await bar.evaluate(
      (box) => box.firstElementChild!.getBoundingClientRect().width / box.clientWidth,
    );
    expect(ratio).toBeCloseTo(used, 1);
  }

  const folders = main.getByRole("list", { name: "Carpetas compartidas" }).getByRole("listitem");
  await expect(folders.getByRole("heading", { level: 3 })).toHaveText(["Trabajo", "Series", "Suelta"]);
  // El espacio de «Trabajo» ya lo dice la tarjeta de su disco.
  await expect(folders.nth(0).getByText("En Disco D", { exact: true })).toBeVisible();
  await expect(folders.nth(1).getByText("En Disco F · 300 GB libres", { exact: true })).toBeVisible();
  await expect(folders.nth(2)).not.toContainText(/En |libres/);
  // Solo falta «Disco G»: a «Fotos E» se entra por su disco.
  await expect(main.getByText("Hay 1 disco sin añadir. Añádelo en Ajustes.")).toBeVisible();
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`axe en Inicio y Ajustes con discos, sin desbordar (${colorScheme})`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await simulate(page);
    for (const path of ["/", "/admin/ajustes"]) {
      for (const width of isMobile(info) ? [320, 390] : [768, 1280]) {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(path);
        await expect(page.getByRole("main").getByText("Disco E", { exact: true }).first()).toBeVisible();
        await expectNoOverflow(page, `${path} a ${width} px`);
        if (path === "/admin/ajustes") {
          // La etiqueta, en una línea: si no cabe junto al nombre, baja entera (§38).
          const [badge] = await page.getByText("Solo lectura", { exact: true }).all();
          expect((await badge!.boundingBox())!.height, `etiqueta a ${width} px`).toBeLessThan(30);
        }
      }
      await expectNoSeriousViolations(page, `${path} con discos (${colorScheme})`);
    }
  });
}

test("escritorio: discos y carpetas en el menú, desplegado y contraído", async ({ page }, info) => {
  test.skip(isMobile(info), "En móvil el menú no lleva carpetas");
  await simulate(page);
  await page.goto("/cuenta");
  const nav = page.getByRole("navigation", { name: "Principal" });
  const disks = nav.getByRole("list", { name: "Discos" });
  const folders = nav.getByRole("list", { name: "Carpetas" });
  const check = async () => {
    await expect(disks.getByRole("link")).toHaveText(["Disco D", "Disco E"]);
    await expect(folders.getByRole("link")).toHaveText(["Trabajo", "Series", "Suelta"]);
    await expect(disks.locator("svg.lucide-hard-drive")).toHaveCount(2);
    await expect(folders.locator("svg.lucide-hard-drive")).toHaveCount(0);
    const above = (await disks.boundingBox())!;
    expect((await folders.boundingBox())!.y).toBeGreaterThanOrEqual(above.y + above.height);
  };
  await check();
  await expect(nav.getByText("Discos", { exact: true })).toBeInViewport();

  // Contraído quedan los iconos, con el nombre para el ratón y el lector de pantalla.
  await nav.getByRole("button", { name: "Menú lateral" }).click();
  await expect.poll(async () => Math.round((await nav.boundingBox())!.width)).toBe(72);
  await check();
  await expect(disks.getByTitle("Disco D", { exact: true })).toBeVisible();
  await expect(disks.locator("svg.lucide-hard-drive").first()).toBeInViewport({ ratio: 1 });
  await expectNoSeriousViolations(page, "menú contraído con discos");
});

test("permisos de un usuario: lo que incluye un disco y lo que ya da", async ({ page }) => {
  await simulate(page);
  const { users } = (await (await page.request.get(`${API}/admin/users`)).json()) as {
    users: { id: string; username: string }[];
  };
  const reader = users.find((user) => user.username === USERS.lector.username)!;
  await page.goto(`/admin/usuarios/${reader.id}`);
  const list = page.getByRole("list", { name: "Permisos por carpeta" });
  const item = (name: string) =>
    list.getByRole("listitem").filter({ has: page.getByRole("radiogroup", { name, exact: true }) });
  const choose = (name: string, level: string) =>
    item(name).getByRole("radio", { name: level, exact: true }).check();

  await expect(list.getByRole("listitem")).toHaveCount(5);
  await expect(list.locator('[data-icon="disk"]')).toHaveCount(2);
  await expect(item("Disco D").getByText("Disco", { exact: true })).toBeVisible();
  await expect(item("Trabajo").getByText("En Disco D", { exact: true })).toBeVisible();
  await expect(list.getByText(/^(Incluye|Ya tiene)/)).toHaveCount(0);

  await choose("Disco D", "Ver");
  const includes = item("Disco D").getByText("Incluye todo lo que hay dentro, también «Trabajo».");
  await expect(includes).toBeVisible();
  await expect(item("Disco D").getByRole("radiogroup")).toHaveAccessibleDescription(/Incluye todo/);
  const already = item("Trabajo").getByText("Ya tiene acceso por Disco D: Ver.");
  await expect(already).toBeVisible();
  await choose("Disco E", "Editar");
  await expect(item("Disco E").getByText("Incluye todas sus carpetas.")).toBeVisible();
  await expectNoOverflow(page, "permisos con avisos");
  // Al final de la página la barra no deja ninguna opción a medio tapar.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expectNoSeriousViolations(page, "permisos con discos");

  // Un permiso propio mayor manda sobre el del disco.
  await choose("Trabajo", "Editar");
  await expect(already).toHaveCount(0);
  await choose("Disco D", "Ninguno");
  await expect(includes).toHaveCount(0);
});

test("Ajustes: discos montados, dónde está cada carpeta y «Quitar disco»", async ({ page }) => {
  await simulate(page);
  await page.goto("/admin/ajustes");
  const mounted = page.getByRole("list", { name: "Discos montados" }).getByRole("listitem");
  // Sin «Fotos E»: su espacio es el de «Disco E».
  await expect(mounted).toHaveCount(5);
  // Casi lleno, como en Inicio; el resto, no.
  await expect(mounted.nth(0).getByText("Casi lleno")).toBeVisible();
  await expect(mounted.getByText("Casi lleno")).toHaveCount(1);
  await expect(mounted.nth(1)).toContainText("742 GB libres de 1,8 TB");
  await expect(mounted.nth(1)).toContainText("1,1 TB usados");
  await expect(mounted.nth(3)).toContainText(/Disco G.*Solo lectura.*Sin añadir.*Espacio desconocido/);
  await expect(mounted.getByText("Sin añadir")).toHaveCount(1);

  const added = page.getByRole("list", { name: "Carpetas añadidas" }).getByRole("listitem");
  for (const [index, place] of [
    "Disco entero",
    "Disco entero",
    "Disco D › Trabajo",
    "Disco F › Series",
    "Carpeta montada",
  ].entries()) {
    await expect(added.nth(index).getByText(place)).toBeVisible();
  }

  await page.getByRole("button", { name: "Quitar el disco Disco D" }).click();
  const whole = page.getByRole("dialog", { name: "Quitar «Disco D»" });
  await expect(whole.getByText("«Trabajo», que está dentro, sigue añadida.")).toBeVisible();
  await expect(whole.getByRole("button", { name: "Quitar disco" })).toBeEnabled();
  await whole.getByRole("button", { name: "Cancelar" }).click();
  await page.getByRole("button", { name: "Quitar la carpeta Trabajo" }).click();
  const folder = page.getByRole("dialog", { name: "Quitar «Trabajo»" });
  await expect(folder.getByText("quien tenga acceso a «Disco D» la seguirá viendo ahí dentro.")).toBeVisible();
  await expect(folder.getByRole("button", { name: "Quitar carpeta" })).toBeEnabled();
  await folder.getByRole("button", { name: "Cancelar" }).click();
  await expect(added).toHaveCount(5);
});

const openGuide = async (page: Page) => {
  await page.getByRole("button", { name: "Cómo conectar otro disco o carpeta" }).click();
  const guide = page.getByRole("dialog", { name: "Cómo conectar otro disco o carpeta" });
  await expect(guide.getByLabel("Ruta en el servidor")).toBeFocused();
  return guide;
};

test("«Cómo conectar otro disco o carpeta»: la ruta y el nombre cambian las órdenes, sin salir del navegador", async ({
  page,
}) => {
  await simulate(page);
  await page.goto("/admin/ajustes");
  await expect(page.getByRole("list", { name: "Discos montados" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  const requests: string[] = [];
  // La letra de las órdenes es un archivo de la propia web: no lleva nada de lo escrito.
  page.on("request", (request) => {
    if (request.resourceType() !== "font") requests.push(`${request.method()} ${request.url()}`);
  });

  const guide = await openGuide(page);
  const path = guide.getByLabel("Ruta en el servidor");
  const name = guide.getByLabel("Nombre", { exact: true });
  const compose = guide.getByRole("textbox", { name: "Líneas para Compose" });
  const run = guide.getByRole("textbox", { name: "Orden que vuelve a crear el contenedor" });
  await expect(guide.getByText(/^Cuando completes la ruta y el nombre/)).toBeVisible();
  await expect(run).toHaveCount(0);

  await path.pressSequentially("h:\\");
  await expect(path).toBeFocused();
  await expect(name).toHaveValue("Disco H");
  await expect(run).toHaveValue(/docker container inspect discodrilo .*`-v %cH:\/:\/shares\/Disco H%c`/);
  const example = guide.getByRole("group", { name: "Ejemplo de la orden" });
  await expect(example).toContainText("-v '…:/shares/Disco E'");
  await expect(example).toContainText("-v 'H:/:/shares/Disco H'");
  await expect(compose).toHaveValue(
    ["      - type: bind", "        source: 'H:/'", "        target: '/shares/Disco H'"].join("\n"),
  );
  await name.fill("Copias");
  await path.fill("/mnt/datos");
  await expect(name).toHaveValue("Copias");
  await expect(example).toContainText("-v '/mnt/datos:/shares/Copias'");
  await guide.getByRole("switch", { name: "Solo lectura" }).click();
  await expect(run).toHaveValue(/`-v %c\/mnt\/datos:\/shares\/Copias:ro%c`/);
  await expect(compose).toHaveValue(/target: '\/shares\/Copias'\n {8}read_only: true$/);

  // Con un nombre que ya está o una ruta a medias no hay orden que copiar.
  await name.fill("Disco E");
  await expect(guide.getByText("Ya hay un disco montado como «Disco E». Usa otro nombre.")).toBeVisible();
  await expect(run).toHaveCount(0);
  await name.fill("Copias");
  await path.fill("datos");
  await expect(guide.getByText(/^Escribe la ruta completa\./)).toBeVisible();
  await expect(run).toHaveCount(0);

  await guide.getByRole("button", { name: "Cerrar", exact: true }).last().click();
  await expect(guide).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Cómo conectar otro disco o carpeta" })).toBeFocused();
  expect(requests).toEqual([]);
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`«Cómo conectar otro disco o carpeta» cabe en la ventana sin cortar ninguna orden (${colorScheme})`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await simulate(page);
    for (const [width, height] of isMobile(info) ? [[320, 640], [390, 844]] : [[1280, 720]]) {
      await page.setViewportSize({ width, height });
      await page.goto("/admin/ajustes");
      const guide = await openGuide(page);
      await guide
        .getByLabel("Ruta en el servidor")
        .fill("/mnt/almacenamiento/copias-de-seguridad/fotografias-familiares");
      const commands = guide.getByRole("textbox").and(guide.locator("textarea"));
      await expect(commands).toHaveCount(4);
      await guide.getByText("Si algo falla", { exact: true }).click();
      await expect(commands).toHaveCount(5);
      const box = (await guide.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(box.y + box.height).toBeLessThanOrEqual(height);
      expect(await guide.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth)).toBe(true);
      for (const command of await commands.all()) {
        const label = await command.getAttribute("aria-label");
        // La orden larga se copia sin leerla: unas líneas y el resto al desplazar.
        if (label === "Orden que vuelve a crear el contenedor") {
          expect((await command.boundingBox())!.height).toBeLessThanOrEqual(120);
          expect(await command.evaluate((field) => field.scrollWidth <= field.clientWidth)).toBe(true);
          continue;
        }
        const cut = await command.evaluate(
          (field) =>
            field.scrollHeight > field.clientHeight || field.scrollWidth > field.clientWidth,
        );
        expect(cut, `«${label}» cortada a ${width} px`).toBe(false);
      }
      await expectNoOverflow(page, `guía a ${width} px`);
      await expectNoSeriousViolations(page, `añadir un disco a ${width} px (${colorScheme})`);
      const close = guide.getByRole("button", { name: "Cerrar", exact: true }).last();
      await close.scrollIntoViewIfNeeded();
      await expect(close).toBeInViewport();
    }
  });
}
