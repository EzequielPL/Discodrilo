// Entorno compartido por la configuración, el globalSetup y las pruebas.
//
// El puerto y el directorio temporal se eligen al cargar la configuración en el
// proceso principal y se guardan en variables de entorno: los workers de
// Playwright las heredan, así que todos ven el mismo servidor.

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

/** Raíz del repositorio (tests/e2e/support → ../../..). */
export const REPO_ROOT = resolve(here, "..", "..", "..");

/** Puerto libre en 127.0.0.1, elegido de forma síncrona con un proceso auxiliar. */
function freePort(): string {
  return execFileSync(process.execPath, [
    "-e",
    "const s=require('net').createServer();s.listen(0,'127.0.0.1',()=>{process.stdout.write(String(s.address().port));s.close()})",
  ])
    .toString()
    .trim();
}

process.env.DISCODRILO_E2E_PORT ??= freePort();
process.env.DISCODRILO_E2E_ROOT ??= mkdtempSync(join(tmpdir(), "discodrilo-e2e-"));

export const PORT = Number(process.env.DISCODRILO_E2E_PORT);
export const BASE_URL = `http://127.0.0.1:${PORT}`;
/** Directorio temporal de esta ejecución: shares, datos, sesiones y registro del servidor. */
export const ROOT = process.env.DISCODRILO_E2E_ROOT;
export const SHARES_DIR = join(ROOT, "shares");
export const DATA_DIR = join(ROOT, "data");
export const AUTH_DIR = join(ROOT, "auth");
export const SERVER_LOG = join(ROOT, "servidor.log");

/**
 * Borra el temporal de esta ejecución (salvo con `DISCODRILO_E2E_KEEP`). En
 * Windows algún archivo puede seguir bloqueado un instante: no es un fallo.
 */
export function removeRoot() {
  if (process.env.DISCODRILO_E2E_KEEP) return;
  try {
    rmSync(ROOT, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    // Se queda en el temporal del sistema.
  }
}

/** Binario real: `DISCODRILO_BIN`, o `target/debug` (o `$CARGO_TARGET_DIR/debug`). */
export function binaryPath(): string {
  if (process.env.DISCODRILO_BIN) return resolve(process.env.DISCODRILO_BIN);
  const target = process.env.CARGO_TARGET_DIR
    ? resolve(process.env.CARGO_TARGET_DIR)
    : join(REPO_ROOT, "target");
  const exe = process.platform === "win32" ? "discodrilo.exe" : "discodrilo";
  return join(target, "debug", exe);
}

export type Role = "admin" | "editora" | "lector";

/** Cuentas de prueba: admin (bienvenida), `editar` y `ver` sobre Documentos. */
export const USERS: Record<Role, { username: string; password: string }> = {
  admin: { username: "admin", password: "admin-e2e-clave" },
  editora: { username: "editora", password: "editora-e2e-clave" },
  lector: { username: "lector", password: "lector-e2e-clave" },
};

/** Sesión guardada (storageState) de cada cuenta. */
export function authFile(role: Role): string {
  return join(AUTH_DIR, `${role}.json`);
}

/** Carpetas montadas por el globalSetup que «preparación» añade enteras (RF-13). */
export const SHARES = { documentos: "Documentos", fotos: "Fotos" } as const;

/**
 * Discos montados sin añadir para `carpetas.spec.ts`, con la carpeta que añade: uno por
 * proyecto, que van a la vez (con nombres distintos: el servidor cambia los repetidos).
 */
export const DISKS = {
  escritorio: { mount: "Disco escritorio", folder: "Familia escritorio" },
  movil: { mount: "Disco movil", folder: "Familia movil" },
} as const;
