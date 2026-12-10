// Arranque del binario real sobre los directorios temporales de entorno.ts
// (DISCODRILO_SHARES_DIR / DISCODRILO_DATA_DIR, ADR 0017). Lo usan el
// globalSetup de las E2E y el de las capturas del README.

import { spawn, type ChildProcess } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  AUTH_DIR,
  BASE_URL,
  DATA_DIR,
  PORT,
  REPO_ROOT,
  ROOT,
  SERVER_LOG,
  SHARES_DIR,
  binaryPath,
  removeRoot,
} from "./entorno";

async function waitUntilReady(timeoutMs: number, exited: () => string | null) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const exit = exited();
    if (exit) throw new Error(`El servidor terminó al arrancar (${exit}). Registro: ${SERVER_LOG}`);
    try {
      const response = await fetch(`${BASE_URL}/api/v1/setup/status`);
      if (response.ok) return;
    } catch {
      // Aún no escucha.
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`El servidor no respondió en ${timeoutMs} ms. Registro: ${SERVER_LOG}`);
}

/**
 * Mata el servidor si Playwright termina sin pasar por el teardown (Ctrl+C,
 * SIGTERM o salida del proceso). Devuelve la función que quita los manejadores.
 */
function killOnExit(server: ChildProcess): () => void {
  const kill = () => {
    if (server.exitCode === null && server.signalCode === null) server.kill();
  };
  const onSignal = (signal: NodeJS.Signals) => {
    kill();
    // Si nadie más atiende la señal, se conserva su efecto por defecto (terminar).
    if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
  };
  process.once("exit", kill);
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  return () => {
    process.off("exit", kill);
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
  };
}

/**
 * Comprueba binario y frontend, crea `data/` y `auth/`, llama a `prepareShares`
 * para poblar `shares/` y arranca el servidor en `PORT`. Devuelve el teardown
 * que lo para y borra el temporal.
 */
export async function startServer(prepareShares: () => void): Promise<() => Promise<void>> {
  const bin = binaryPath();
  if (!existsSync(bin)) {
    removeRoot();
    throw new Error(
      `No existe el binario ${bin}. Compílalo antes: (cd frontend && npm run build) && cargo build -p discodrilo`,
    );
  }
  const index = join(REPO_ROOT, "frontend", "dist", "index.html");
  if (!existsSync(index) || !readFileSync(index, "utf8").includes('id="root"')) {
    removeRoot();
    throw new Error("Falta el frontend compilado: ejecuta `npm run build` en frontend/ y recompila el backend.");
  }

  mkdirSync(DATA_DIR, { recursive: true });
  mkdirSync(AUTH_DIR, { recursive: true });
  mkdirSync(SHARES_DIR, { recursive: true });
  prepareShares();

  const log = createWriteStream(SERVER_LOG);
  const server = spawn(bin, [], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT),
      DISCODRILO_SHARES_DIR: SHARES_DIR,
      DISCODRILO_DATA_DIR: DATA_DIR,
      TZ: "UTC",
      RUST_LOG: process.env.RUST_LOG ?? "info",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout.pipe(log);
  server.stderr.pipe(log);
  let exit: string | null = null;
  server.on("exit", (code, signal) => {
    exit = `código ${code ?? "-"}, señal ${signal ?? "-"}`;
  });
  const stopWatching = killOnExit(server);

  try {
    await waitUntilReady(30_000, () => exit);
  } catch (error) {
    // Se conserva el temporal: el error remite a su servidor.log.
    stopWatching();
    server.kill();
    throw error;
  }

  return async () => {
    stopWatching();
    if (exit === null) {
      const stopped = new Promise((resolve) => server.once("exit", resolve));
      server.kill();
      await Promise.race([stopped, new Promise((resolve) => setTimeout(resolve, 5_000))]);
    }
    log.end();
    removeRoot();
  };
}
