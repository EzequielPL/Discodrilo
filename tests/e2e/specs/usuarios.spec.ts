// Cambios de un usuario sin guardar (ADR 0027 §112 y §118): qué cambia, la barra al pie, que
// no se pierda al salir, al cerrar la sesión ni al pasar a administrador, y que se guarde.

import { expect, test } from "@playwright/test";
import { API, apiAs, isMobile, logout, shareId } from "../support/api";
import { expectNoSeriousViolations } from "../support/axe";
import { SHARES, authFile } from "../support/entorno";

test.use({ storageState: authFile("admin") });

test("permisos sin guardar: se señalan, se avisa al salir y se guardan", async ({ page }, info) => {
  const username = `permisos-${isMobile(info) ? "movil" : "escritorio"}-${info.retry}`;
  const { api, csrf } = await apiAs("admin");
  const headers = { "X-CSRF-Token": csrf };
  const documents = await shareId();
  const created = await api.post(`${API}/admin/users`, {
    headers,
    data: {
      username,
      password: "permisos-e2e-clave",
      role: "user",
      permissions: [{ share_id: documents, level: "edit" }],
    },
  });
  expect(created.status()).toBe(201);
  const { id } = (await created.json()) as { id: string };
  const level = async () => {
    const user = (await (await api.get(`${API}/admin/users/${id}`)).json()) as {
      permissions: { share_id: string; level: string }[];
    };
    return user.permissions.find((item) => item.share_id === documents)?.level ?? "none";
  };

  // Hay una versión nueva: su aviso no debe tapar «Guardar permisos».
  await page.route("**/api/v1/admin/updates", async (route) => {
    const response = await route.fetch();
    const latest = { version: "99.0.0", published_at: "2026-12-23T12:00:00Z", url: "https://github.com" };
    await route.fulfill({ json: { ...(await response.json()), latest, update_available: true } });
  });
  try {
    await page.goto(`/admin/usuarios/${id}`);
    const list = page.getByRole("list", { name: "Permisos por carpeta" });
    const item = list.getByRole("listitem").filter({ hasText: SHARES.documentos });
    const bar = page.getByRole("region", { name: "Cambios sin guardar" });
    await expect(item).toBeVisible();
    await expect(bar).toHaveCount(0);

    await item.getByText("Ver", { exact: true }).click();
    await expect(item.getByText("Antes: Editar")).toBeVisible();
    await expect(bar).toBeInViewport({ ratio: 1 });
    if (!isMobile(info)) {
      const toast = page.getByTestId("toasts-polite").getByText(/99\.0\.0 disponible/);
      const toastBox = (await toast.boundingBox())!;
      expect(toastBox.y + toastBox.height).toBeLessThanOrEqual((await bar.boundingBox())!.y);
    }
    await expect(bar).toContainText("1 cambio sin guardar");
    await expect(bar).toContainText(`${username} solo podrá ver «${SHARES.documentos}»`);
    // La barra no tapa la fila que se acaba de cambiar.
    const rowBox = (await item.boundingBox())!;
    expect(rowBox.y + rowBox.height).toBeLessThanOrEqual((await bar.boundingBox())!.y);

    if (!isMobile(info)) {
      // Abrir el menú del usuario, fijo al pie, no mueve la página (§118).
      const scrollY = () => page.evaluate(() => window.scrollY);
      const before = await scrollY();
      await page.getByRole("button", { name: /^Usuario: / }).click();
      await expect(page.getByRole("menuitem", { name: "Mi cuenta" })).toBeFocused();
      expect(await scrollY()).toBe(before);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("menu")).toHaveCount(0);
      expect(await scrollY()).toBe(before);
    }

    // Con el teclado, el foco no queda detrás de la barra.
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.getByLabel("Usuario", { exact: true }).focus();
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press("Tab");
      const hidden = await page.evaluate(() => {
        const element = document.activeElement!;
        const bar = document.querySelector("[data-save-bar]")!;
        if (!element.closest("main") || bar.contains(element)) return false;
        const box = element.getBoundingClientRect();
        const top = bar.getBoundingClientRect();
        return box.bottom > top.top && box.top < top.bottom;
      });
      expect(hidden, `Tab ${i + 1}: foco tapado`).toBe(false);
    }

    // Al final de la página la barra va detrás de los permisos: ninguno a medio tapar.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await expectNoSeriousViolations(page, `permisos sin guardar (${colorScheme})`);
    }
    if (isMobile(info)) {
      // Encima de la barra de secciones, no detrás (§114).
      const nav = (await page.getByRole("navigation", { name: "Principal" }).boundingBox())!;
      const box = (await bar.boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(nav.y);
    }

    // Salir pregunta; quedarse conserva el cambio.
    const nav = page.getByRole("navigation", { name: "Principal" });
    const leave = page.getByRole("dialog", { name: "¿Salir sin guardar?" });
    await nav.getByRole("link", { name: "Papelera" }).click();
    await expect(leave).toBeVisible();
    await expectNoSeriousViolations(page, "salir sin guardar");
    await leave.getByRole("button", { name: "Seguir aquí" }).click();
    await expect(leave).toBeHidden();
    await expect(bar).toBeVisible();

    await bar.getByRole("button", { name: "Guardar permisos" }).click();
    await expect(page.getByText("Permisos guardados.")).toBeVisible();
    await expect(bar).toHaveCount(0);
    await expect(item.getByText("Antes: Editar")).toHaveCount(0);
    expect(await level()).toBe("view");

    // Descartar vuelve a lo guardado; salir sin guardar no guarda nada.
    await item.getByText("Ninguno", { exact: true }).click();
    await bar.getByRole("button", { name: "Descartar" }).click();
    await expect(bar).toHaveCount(0);
    await expect(item.getByRole("radio", { name: "Ver" })).toBeChecked();
    await item.getByText("Ninguno", { exact: true }).click();
    await nav.getByRole("link", { name: "Papelera" }).click();
    await leave.getByRole("button", { name: "Salir sin guardar" }).click();
    await expect(page.getByRole("heading", { name: "Papelera", level: 1 })).toBeVisible();
    expect(await level()).toBe("view");
  } finally {
    await api.delete(`${API}/admin/users/${id}`, { headers });
    await api.dispose();
  }
});

test("datos sin guardar: botón, cerrar sesión y pasar a administrador", async ({ page }, info) => {
  const username = `datos-${isMobile(info) ? "movil" : "escritorio"}-${info.retry}`;
  const { api, csrf } = await apiAs("admin");
  const headers = { "X-CSRF-Token": csrf };
  const documents = await shareId();
  const created = await api.post(`${API}/admin/users`, {
    headers,
    data: {
      username,
      password: "datos-e2e-clave",
      role: "user",
      permissions: [{ share_id: documents, level: "view" }],
    },
  });
  expect(created.status()).toBe(201);
  const { id } = (await created.json()) as { id: string };
  const role = async () =>
    ((await (await api.get(`${API}/admin/users/${id}`)).json()) as { role: string }).role;

  // Confirmar el cierre cerraría la sesión que comparten las demás pruebas: solo se cancela.
  let logouts = 0;
  await page.route("**/api/v1/auth/logout", (route) => {
    logouts += 1;
    return route.abort();
  });
  try {
    await page.goto(`/admin/usuarios/${id}`);
    const save = page.getByRole("button", { name: "Guardar datos" });
    const name = page.getByLabel("Usuario", { exact: true });
    await expect(save).toBeDisabled();
    await name.fill(`${username}-x`);
    await expect(save).toBeEnabled();

    await logout(page);
    const closing = page.getByRole("dialog", { name: "¿Cerrar sesión sin guardar?" });
    await expect(closing).toContainText(`Los datos de «${username}» tienen 1 cambio sin guardar.`);
    await expect(closing).toBeInViewport({ ratio: 1 });
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await expectNoSeriousViolations(page, `cerrar sesión sin guardar (${colorScheme})`);
    }
    await closing.getByRole("button", { name: "Seguir aquí" }).click();
    await expect(closing).toBeHidden();
    await expect(page.getByRole("button", { name: /^Usuario: / })).toBeFocused();
    expect(logouts).toBe(0);
    await name.fill(username);
    await expect(save).toBeDisabled();

    const item = page
      .getByRole("list", { name: "Permisos por carpeta" })
      .getByRole("listitem")
      .filter({ hasText: SHARES.documentos });
    await item.getByText("Editar", { exact: true }).click();
    await page.getByLabel("Rol").selectOption("admin");
    await save.click();
    const promote = page.getByRole("dialog", { name: "¿Pasar a administrador?" });
    await expect(promote).toBeVisible();
    await expectNoSeriousViolations(page, "pasar a administrador");
    await promote.getByRole("button", { name: "Seguir aquí" }).click();
    await expect(item.getByRole("radio", { name: "Editar" })).toBeChecked();
    expect(await role()).toBe("user");

    await save.click();
    await promote.getByRole("button", { name: "Pasar a administrador" }).click();
    await expect(page.getByText("Cambios guardados.")).toBeVisible();
    await expect(page.getByRole("region", { name: "Cambios sin guardar" })).toHaveCount(0);
    await expect(save).toBeDisabled();
    expect(await role()).toBe("admin");
  } finally {
    await api.delete(`${API}/admin/users/${id}`, { headers });
    await api.dispose();
  }
});

test("crear usuario: si falta algo, lleva al primer error (ADR 0027 §139)", async ({ page }) => {
  const { width } = page.viewportSize()!;
  await page.setViewportSize({ width, height: 500 });
  await page.goto("/admin/usuarios");
  await page.getByRole("button", { name: "Nuevo usuario" }).click();
  const username = page.getByLabel("Usuario", { exact: true });
  const submit = page.getByRole("button", { name: "Crear usuario" });
  await submit.scrollIntoViewIfNeeded();
  // Sin esto la prueba no diría nada: el campo tiene que quedar fuera de la vista.
  await expect(username).not.toBeInViewport();
  await submit.click();
  await expect(username).toBeFocused();
  await expect(username).toBeInViewport({ ratio: 1 });
  await expect(page.getByText("Escribe un nombre de usuario.")).toBeInViewport({ ratio: 1 });
});

test("al recorrer la página con el teclado, el foco se ve entero (ADR 0027 §140)", async ({ page }) => {
  await page.goto("/admin/usuarios");
  await page.getByRole("button", { name: "Nuevo usuario" }).click();
  await expect(page.getByRole("radiogroup", { name: SHARES.documentos })).toBeVisible();
  await page.getByLabel("Usuario", { exact: true }).focus();
  // Distancia del contorno del foco al borde de la ventana o a la barra móvil.
  const room = () =>
    page.evaluate(() => {
      const active = document.activeElement!;
      const host = active.classList.contains("sr-only") ? active.closest("label")! : active;
      const box = host.getBoundingClientRect();
      const style = getComputedStyle(host);
      const outline = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
      const nav = document.querySelector("[data-mobile-nav]");
      const floor = nav ? nav.getBoundingClientRect().top : window.innerHeight;
      return {
        inMain: active.closest("main") !== null,
        name: active.getAttribute("aria-label") ?? active.textContent ?? "",
        top: box.top - outline,
        bottom: floor - box.bottom - outline,
      };
    });
  const { width } = page.viewportSize()!;
  // Con varios altos de ventana, el borde cae en controles distintos. Medio píxel, por el redondeo.
  for (const height of [420, 500, 580]) {
    await page.setViewportSize({ width, height });
    await page.getByLabel("Usuario", { exact: true }).focus();
    for (const key of ["Tab", "Shift+Tab"]) {
      for (let step = 0; step < 12; step++) {
        await page.keyboard.press(key);
        const at = await room();
        if (!at.inMain) break;
        const where = `${key} ${step} a ${height} px: ${at.name}`;
        expect(at.top, where).toBeGreaterThan(-0.5);
        expect(at.bottom, where).toBeGreaterThan(-0.5);
      }
    }
  }
});
