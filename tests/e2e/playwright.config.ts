import { defineConfig, devices } from "@playwright/test";
import { BASE_URL } from "./support/entorno";

/**
 * E2E de Discodrilo (ADR 0027 §11): solo Chromium, contra el binario real
 * arrancado por global-setup.ts con shares temporales.
 *
 * - «preparación»: bienvenida (crea el admin), usuarios de prueba y sesiones.
 * - «escritorio» y «móvil» (Pixel 7 emulado en Chromium): los flujos de README.md.
 */
export default defineConfig({
  testDir: "./specs",
  globalSetup: "./global-setup.ts",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // Un único servidor: pocas sesiones simultáneas bastan y evitan esperas falsas.
  workers: 2,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: BASE_URL,
    locale: "es-ES",
    timezoneId: "UTC",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "preparación",
      testMatch: /preparacion\.setup\.ts/,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "escritorio",
      testMatch: /\.spec\.ts$/,
      dependencies: ["preparación"],
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "móvil",
      testMatch: /\.spec\.ts$/,
      dependencies: ["preparación"],
      use: { ...devices["Pixel 7"] },
    },
  ],
});
