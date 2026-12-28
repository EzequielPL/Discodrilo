// Permisos de un usuario sin guardar (ADR 0027 §112): qué cambia, la barra al pie, que no
// se pierda al salir y que se guarde.

import { expect, test } from "@playwright/test";
import { API, apiAs, isMobile, shareId } from "../support/api";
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
