/// <reference types="vitest/config" />
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { fileURLToPath, URL } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/**
 * Deja junto a cada texto de `dist` su versión `.gz`, que el servidor embebe y entrega a
 * los navegadores (ADR 0027 §160). Las tipografías `woff2` ya van comprimidas.
 */
function gzipAssets(): Plugin {
  return {
    name: "gzip-assets",
    apply: "build",
    closeBundle() {
      const dist = fileURLToPath(new URL("./dist/", import.meta.url));
      for (const file of readdirSync(dist, { recursive: true, encoding: "utf8" })) {
        if (!/\.(?:css|html|js|mjs|svg)$/.test(file)) continue;
        writeFileSync(`${dist}${file}.gz`, gzipSync(readFileSync(dist + file), { level: 9 }));
      }
    },
  };
}

// En desarrollo, el backend corre en :8080 y Vite reenvía la API y el MCP.
export default defineConfig({
  plugins: [react(), tailwindcss(), gzipAssets()],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  server: {
    proxy: {
      "/api": "http://localhost:8080",
      "/mcp": "http://localhost:8080",
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./tests/setup.ts"],
  },
});
