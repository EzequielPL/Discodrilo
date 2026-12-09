// Arranca el binario real de Discodrilo sobre directorios temporales
// (DISCODRILO_SHARES_DIR / DISCODRILO_DATA_DIR, ADR 0017) con shares de prueba.
//
// Requisitos previos (ver README): `npm run build` en frontend/ y `cargo build`
// en la raíz. Devuelve el teardown que para el servidor y borra los temporales.

import { spawn, type ChildProcess } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SVG_WITH_SCRIPT, TEXT_CONTENT, pdf, png } from "./support/archivos";
import {
  AUTH_DIR,
  BASE_URL,
  DATA_DIR,
  PORT,
  REPO_ROOT,
  ROOT,
  SERVER_LOG,
  SHARES,
  SHARES_DIR,
  binaryPath,
  removeRoot,
} from "./support/entorno";

function write(path: string, content: string | Buffer) {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, content);
}

/** Shares y archivos de prueba. Las pruebas que modifican crean su propia carpeta. */
function prepareShares() {
  const docs = join(SHARES_DIR, SHARES.documentos);
  mkdirSync(join(docs, "Proyectos"), { recursive: true });
  write(join(docs, "notas.txt"), TEXT_CONTENT);
  // Carpeta del visor: en orden por nombre, imagen, svg, pdf, texto y no admitido.
  const viewer = join(docs, "Visor");
  write(join(viewer, "a-foto.png"), png());
  write(join(viewer, "b-dibujo.svg"), SVG_WITH_SCRIPT);
  write(join(viewer, "c-manual.pdf"), pdf());
  write(join(viewer, "d-notas.txt"), TEXT_CONTENT);
  write(join(viewer, "e-datos.bin"), Buffer.from([0, 1, 2, 3]));
  mkdirSync(join(SHARES_DIR, SHARES.fotos), { recursive: true });
  write(join(SHARES_DIR, SHARES.fotos, "portada.png"), png(32, [74, 222, 128]));

  // Symlink que sale del share: solo en Linux (en Windows crear symlinks pide privilegios).
  if (process.platform !== "win32") {
    const outside = join(ROOT, "fuera");
    mkdirSync(outside, { recursive: true });
    write(join(outside, "secreto.txt"), "no debe verse\n");
    mkdirSync(join(docs, "Enlaces"), { recursive: true });
    symlinkSync(outside, join(docs, "Enlaces", "fuera"));
  }
}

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

export default async function globalSetup() {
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
