import { expect, test } from "@playwright/test";
import { explorerUrl, isMobile, logout, shareId } from "../support/api";
import { USERS } from "../support/entorno";

test.use({ storageState: { cookies: [], origins: [] } });

test("login: marca, formulario y panel decorativo solo en escritorio", async ({ page }, info) => {
  await page.goto("/login");
  await expect(page).toHaveTitle("Iniciar sesión — Discodrilo");
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(page.getByRole("banner").getByRole("img", { name: "discodrilo" })).toBeVisible();
  await expect(page.getByText("Entra con tu usuario y contraseña.")).toBeVisible();
  const main = page.getByRole("main");
  await expect(main.getByLabel("Usuario")).toBeVisible();
  await expect(main.getByRole("button", { name: "Entrar" })).toBeVisible();
  const panel = page.getByTestId("panel-ilustracion");
  if (isMobile(info)) {
    await expect(panel).toBeHidden();
  } else {
    await expect(panel).toBeVisible();
    await expect(panel).toHaveAttribute("aria-hidden", "true");
    // Ilustración propia en SVG en línea: sin imágenes externas.
    await expect(panel.locator("svg")).toBeVisible();
    await expect(panel.locator("img, image")).toHaveCount(0);
  }
  // Nada se sale de la pantalla (390–412 px en móvil).
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  // El botón ocupa el ancho del formulario y tiene área táctil de 44 px.
  const button = await main.getByRole("button", { name: "Entrar" }).boundingBox();
  const field = await main.getByLabel("Usuario").boundingBox();
  expect(Math.round(button!.width)).toBe(Math.round(field!.width));
  expect(button!.height).toBeGreaterThanOrEqual(44);
});

test("login: cabe sin scroll a 1280×720, 1366×768 y 1920×1080 (ADR 0027 §56)", async ({ page }, info) => {
  test.skip(isMobile(info), "Solo en el proyecto «escritorio»");
  await page.goto("/login");
  const submit = page.getByRole("button", { name: "Entrar" });
  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 1366, height: 768 },
    { width: 1920, height: 1080 },
  ]) {
    await page.setViewportSize(viewport);
    await expect(submit).toBeInViewport({ ratio: 1 });
    const scroll = await page.evaluate(
      () => document.documentElement.scrollHeight - window.innerHeight,
    );
    expect(scroll, `login a ${viewport.width}×${viewport.height}`).toBeLessThanOrEqual(0);
  }
});

test("login: error de credenciales y retorno a la ruta original", async ({ page }) => {
  const target = explorerUrl(await shareId(), "Proyectos");
  await page.goto(target);
  await expect(page).toHaveURL(/\/login\?next=/);
  await expect(page.getByRole("heading", { name: "Bienvenido a Discodrilo", level: 1 })).toBeVisible();

  await page.getByLabel("Usuario").fill(USERS.lector.username);
  await page.getByLabel("Contraseña", { exact: true }).fill("contraseña-incorrecta");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByRole("alert")).toBeVisible();

  await page.getByLabel("Contraseña", { exact: true }).fill(USERS.lector.password);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(new RegExp(`${target.replace(/[/]/g, "\\/")}$`));
  await expect(page.getByRole("link", { name: "Proyectos", exact: true }).last()).toHaveAttribute(
    "aria-current",
    "page",
  );
});

test("la contraseña se puede ver al entrar, sin perder el foco ni el cursor (ADR 0027 §135)", async ({
  page,
}) => {
  await page.goto("/login");
  const field = page.getByLabel("Contraseña", { exact: true });
  await field.click();
  await page.keyboard.type("secreta");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await page.getByRole("button", { name: "Mostrar contraseña" }).click();
  await expect(field).toHaveAttribute("type", "text");
  await expect(field).toBeFocused();
  // Se sigue escribiendo donde se estaba.
  await page.keyboard.type("X");
  await expect(field).toHaveValue("secreXta");
  await page.getByRole("button", { name: "Ocultar contraseña" }).click();
  await expect(field).toHaveAttribute("type", "password");
  await expect(field).toBeFocused();
  await expect(page).toHaveURL(/\/login$/);
});

test("cerrar sesión vuelve al login y la ruta protegida lo pide de nuevo", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Usuario").fill(USERS.editora.username);
  await page.getByLabel("Contraseña", { exact: true }).fill(USERS.editora.password);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByRole("heading", { name: "Inicio", level: 1 })).toBeVisible();
  await logout(page);
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/cuenta");
  await expect(page).toHaveURL(/\/login\?next=%2Fcuenta$/);
});
