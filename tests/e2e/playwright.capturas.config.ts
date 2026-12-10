import { defineConfig } from "@playwright/test";
import { BASE_URL } from "./support/entorno";

/**
 * Capturas del README (ADR 0030 §7), no son pruebas: arrancan el binario real
 * con datos de ejemplo (capturas/preparar.ts) y guardan PNG en docs/screenshots.
 *
 *   cd tests/e2e && npm run capturas
 */
export default defineConfig({
  testDir: "./capturas",
  testMatch: /\.capturas\.ts$/,
  globalSetup: "./capturas/preparar.ts",
  timeout: 120_000,
  expect: { timeout: 15_000 },
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  outputDir: "./test-results/capturas",
  use: {
    baseURL: BASE_URL,
    browserName: "chromium",
    locale: "es-ES",
    timezoneId: "Europe/Madrid",
    reducedMotion: "reduce",
  },
});
