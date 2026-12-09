import { expect, test } from "@playwright/test";
import { explorerUrl, shareId } from "../support/api";
import { USERS } from "../support/entorno";

test.use({ storageState: { cookies: [], origins: [] } });

test("login: error de credenciales y retorno a la ruta original", async ({ page }) => {
  const target = explorerUrl(await shareId(), "Proyectos");
  await page.goto(target);
  await expect(page).toHaveURL(/\/login\?next=/);
  await expect(page.getByRole("heading", { name: "Iniciar sesión" })).toBeVisible();

  await page.getByLabel("Usuario").fill(USERS.lector.username);
  await page.getByLabel("Contraseña").fill("contraseña-incorrecta");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByRole("alert")).toBeVisible();

  await page.getByLabel("Contraseña").fill(USERS.lector.password);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(new RegExp(`${target.replace(/[/]/g, "\\/")}$`));
  await expect(page.getByRole("link", { name: "Proyectos", exact: true }).last()).toHaveAttribute(
    "aria-current",
    "page",
  );
});

test("cerrar sesión vuelve al login y la ruta protegida lo pide de nuevo", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Usuario").fill(USERS.editora.username);
  await page.getByLabel("Contraseña").fill(USERS.editora.password);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByRole("heading", { name: "Inicio", level: 1 })).toBeVisible();
  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/cuenta");
  await expect(page).toHaveURL(/\/login\?next=%2Fcuenta$/);
});
