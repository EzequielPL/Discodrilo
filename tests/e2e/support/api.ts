// Ayudas para las pruebas: API REST con la sesión de cada cuenta y archivos en disco.

import { expect, request, type APIRequestContext, type Locator, type Page, type TestInfo } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BASE_URL, SHARES, SHARES_DIR, authFile, type Role } from "./entorno";

export const API = "/api/v1";

/** Cliente REST con la sesión guardada de `role` y su token CSRF (ADR 0018). */
export async function apiAs(role: Role): Promise<{ api: APIRequestContext; csrf: string }> {
  const api = await request.newContext({ baseURL: BASE_URL, storageState: authFile(role) });
  const me = await api.get(`${API}/me`);
  if (!me.ok()) throw new Error(`GET /me como ${role}: ${me.status()}`);
  const { csrf_token: csrf } = (await me.json()) as { csrf_token: string };
  return { api, csrf };
}

let shareIds: Record<string, string> | null = null;

/** Id de un share por su nombre (consulta como admin una vez por worker). */
export async function shareId(name: string = SHARES.documentos): Promise<string> {
  if (!shareIds) {
    const { api } = await apiAs("admin");
    const body = (await (await api.get(`${API}/shares`)).json()) as {
      shares: { id: string; name: string }[];
    };
    shareIds = Object.fromEntries(body.shares.map((share) => [share.name, share.id]));
    await api.dispose();
  }
  const id = shareIds[name];
  if (!id) throw new Error(`No existe el share ${name}`);
  return id;
}

/** URL del explorador (mismo formato que `explorerHref` del frontend). */
export function explorerUrl(id: string, path = ""): string {
  const segments = path.split("/").filter(Boolean).map(encodeURIComponent);
  return `/s/${encodeURIComponent(id)}/${segments.join("/")}`;
}

/**
 * Carpeta propia de una prueba dentro de `Documentos/Proyectos`, creada
 * directamente en disco (el servidor lista el disco en cada petición). El nombre
 * incluye el proyecto para que «escritorio» y «móvil» no se pisen.
 *
 * Nunca en la raíz de Documentos: las carpetas se listan antes que los archivos
 * y, en móvil, cada carpeta nueva allí empuja `notas.txt` fuera de la parte
 * visible de la lista virtualizada, que otras pruebas buscan.
 *
 * `name` es el nombre de la carpeta (títulos, migas); `path`, su ruta en el
 * share (URLs, API).
 */
export function testFolder(info: TestInfo, base: string, files: Record<string, string | Buffer> = {}) {
  const name = `${base}-${info.project.name === "móvil" ? "movil" : info.project.name}-${info.retry}`;
  const path = `Proyectos/${name}`;
  const dir = join(SHARES_DIR, SHARES.documentos, path);
  mkdirSync(dir, { recursive: true });
  for (const [file, content] of Object.entries(files)) writeFileSync(join(dir, file), content);
  return { name, path, dir };
}

/**
 * Deja algo de Fotos en la papelera: con lo eliminado de una sola carpeta no se
 * ofrece el filtro (ADR 0027 §138).
 */
export async function trashPhoto(info: TestInfo) {
  const name = `papelera-${info.testId}-${info.retry}.txt`;
  writeFileSync(join(SHARES_DIR, SHARES.fotos, name), "x\n");
  const { api, csrf } = await apiAs("admin");
  const moved = await api.post(`${API}/shares/${await shareId(SHARES.fotos)}/trash`, {
    headers: { "X-CSRF-Token": csrf },
    data: { paths: [name] },
  });
  if (!moved.ok()) throw new Error(`Papelera de ${SHARES.fotos}: ${moved.status()}`);
  await api.dispose();
}

/** Fila o tarjeta del listado, en cualquiera de sus rejillas, por nombre exacto del archivo o carpeta. */
export function row(page: Page, name: string) {
  return page
    .getByRole("grid")
    .getByRole("row")
    .filter({ has: page.getByText(name, { exact: true }) });
}

/**
 * Px de 1rem en la página: 16 en móvil y tablet; 18 (112,5 %) de 1024 a 1535 px
 * y 20 (125 %) desde 1536 px (escala de escritorio, ADR 0027 §50).
 */
export function remPx(page: Page): Promise<number> {
  return page.evaluate(() => Number.parseFloat(getComputedStyle(document.documentElement).fontSize));
}

/** Cierra la sesión desde el menú del usuario: en la cabecera en móvil, al pie del menú en escritorio. */
export async function logout(page: Page) {
  await page.getByRole("button", { name: /^Usuario: / }).click();
  await page.getByRole("menuitem", { name: "Cerrar sesión" }).click();
}

/** Elige una acción sobre un elemento: su menú «⋯» en móvil y la barra en escritorio. */
export async function actOn(page: Page, info: TestInfo, name: string, action: string) {
  if (isMobile(info)) {
    await page.getByRole("button", { name: `Acciones de ${name}` }).click();
    await page.getByRole("menuitem", { name: action }).click();
  } else {
    await row(page, name).click();
    await page.getByRole("toolbar", { name: "Acciones" }).getByRole("button", { name: action }).click();
  }
}

export function isMobile(info: TestInfo): boolean {
  return info.project.name === "móvil";
}

/** Deja elegida la vista de las carpetas antes de abrir la página (ADR 0027 §100). */
export async function useView(page: Page, view: "lista" | "cuadricula") {
  await page.addInitScript((value) => localStorage.setItem("discodrilo:vista-carpetas", value), view);
}

/** Pulsación larga con el dedo en el centro de una fila o tarjeta. */
export async function longPress(page: Page, target: Locator) {
  const box = (await target.boundingBox())!;
  const point = { clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 };
  const touch = { ...point, button: 0, pointerType: "touch", isPrimary: true };
  await target.dispatchEvent("pointerdown", touch);
  await page.waitForTimeout(700);
  await target.dispatchEvent("pointerup", touch);
}

/** Lo que abre el buscador: una lupa y, en Inicio de escritorio, un campo con texto (ADR 0027 §115). */
export function searchButton(page: Page): Locator {
  return page.getByRole("button", { name: /^Buscar( archivos y carpetas)?$/ });
}

/** Abre el buscador flotante y devuelve su campo (ADR 0027 §93). */
export async function openSearch(page: Page): Promise<Locator> {
  await searchButton(page).click();
  const box = page.getByRole("searchbox", { name: /Buscar en/ });
  await expect(box).toBeFocused();
  return box;
}
