// Proyecto «preparación»: bienvenida con el binario recién arrancado (crea el
// admin y elige la primera carpeta), usuarios con `editar` y `ver`, y sesiones
// guardadas para el resto.

import { expect, request, test as setup } from "@playwright/test";
import { API } from "../support/api";
import { BASE_URL, SHARES, USERS, authFile, type Role } from "../support/entorno";

setup("bienvenida: validación, primer administrador y primera carpeta", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/bienvenida$/);
  await expect(page.getByRole("heading", { name: "Te damos la bienvenida", level: 1 })).toBeVisible();
  await expect(page).toHaveTitle("Bienvenida — Discodrilo");

  // Cabe sin scroll a 1280×720 y 1366×768 (escala de 112,5 %), y también a
  // 1920×1080 y en móvil, sin desbordar en horizontal (ADR 0027 §56).
  const submit = page.getByRole("button", { name: "Crear administrador" });
  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 1366, height: 768 },
    { width: 1920, height: 1080 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    await expect(submit).toBeInViewport({ ratio: 1 });
    const scroll = await page.evaluate(() => ({
      y: document.documentElement.scrollHeight - window.innerHeight,
      x: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }));
    expect(scroll, `bienvenida a ${viewport.width}×${viewport.height}`).toEqual({ y: 0, x: 0 });
  }
  await page.setViewportSize({ width: 1280, height: 720 });

  // Errores de validación antes de enviar.
  await page.getByRole("button", { name: "Crear administrador" }).click();
  await expect(page.getByText("Escribe un nombre de usuario.")).toBeVisible();
  await expect(page.getByText("La contraseña debe tener al menos 8 caracteres.")).toBeVisible();

  await page.getByLabel("Usuario").fill(USERS.admin.username);
  await page.getByLabel("Contraseña", { exact: true }).fill(USERS.admin.password);
  await page.getByLabel("Repite la contraseña").fill("otra-cosa-distinta");
  await page.getByRole("button", { name: "Crear administrador" }).click();
  await expect(page.getByText("Las contraseñas no coinciden.")).toBeVisible();

  await page.getByLabel("Repite la contraseña").fill(USERS.admin.password);
  await page.getByRole("button", { name: "Crear administrador" }).click();

  // Segundo paso (RF-13): nada se comparte hasta elegirlo.
  await expect(page).toHaveURL(/\/bienvenida\/carpetas$/);
  await expect(page.getByRole("heading", { name: "Elige tus carpetas", level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "Ahora no" })).toBeVisible();
  const disks = page.getByRole("list", { name: "Discos" });
  await disks.getByRole("button", { name: SHARES.documentos }).click();
  // Dentro se ven sus carpetas y se puede añadir entero.
  await expect(
    page.getByRole("list", { name: "Carpetas" }).getByRole("button", { name: "Proyectos" }),
  ).toBeVisible();
  await page.getByRole("button", { name: `Añadir «${SHARES.documentos}»` }).click();
  await expect(
    page.getByText(`Se añadió «${SHARES.documentos}». Da acceso desde «Usuarios».`),
  ).toBeVisible();
  // Lo añadido se puede abrir: dentro se puede añadir aparte una de sus carpetas.
  await expect(disks.getByRole("button", { name: /^Documentos.*Ya añadida/ })).toBeEnabled();
  await page.getByRole("button", { name: "Continuar" }).click();

  await expect(page.getByRole("heading", { name: "Inicio", level: 1 })).toBeVisible();
  await expect(
    page.getByRole("list", { name: "Carpetas compartidas" }).getByRole("listitem"),
  ).toHaveText([new RegExp(SHARES.documentos)]);
  await page.context().storageState({ path: authFile("admin") });

  // Tras el setup, la bienvenida ya no está disponible.
  await page.goto("/bienvenida");
  await expect(page).toHaveURL(/\/$/);
});

setup("usuarios de prueba con `editar` y `ver` y sus sesiones", async () => {
  const admin = await request.newContext({ baseURL: BASE_URL, storageState: authFile("admin") });
  const me = (await (await admin.get(`${API}/me`)).json()) as { csrf_token: string };
  const headers = { "X-CSRF-Token": me.csrf_token };
  const added = await admin.post(`${API}/admin/shares`, {
    headers,
    data: { mount: SHARES.fotos, path: "" },
  });
  expect(added.status(), "añadir Fotos").toBe(201);
  const shares = (await (await admin.get(`${API}/admin/shares`)).json()) as {
    shares: { id: string; name: string }[];
  };
  const id = (name: string) => shares.shares.find((share) => share.name === name)!.id;

  const permissions: Record<Exclude<Role, "admin">, { share_id: string; level: string }[]> = {
    editora: [
      { share_id: id(SHARES.documentos), level: "edit" },
      { share_id: id(SHARES.fotos), level: "edit" },
    ],
    lector: [{ share_id: id(SHARES.documentos), level: "view" }],
  };
  for (const role of ["editora", "lector"] as const) {
    const created = await admin.post(`${API}/admin/users`, {
      headers,
      data: { ...USERS[role], role: "user", permissions: permissions[role] },
    });
    expect(created.status(), `crear ${role}`).toBe(201);

    const session = await request.newContext({ baseURL: BASE_URL });
    const login = await session.post(`${API}/auth/login`, {
      headers: { "X-CSRF-Token": "1" },
      data: USERS[role],
    });
    expect(login.ok(), `login ${role}`).toBe(true);
    await session.storageState({ path: authFile(role) });
    await session.dispose();
  }
  await admin.dispose();
});
