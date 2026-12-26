// Arranca el binario real de Discodrilo sobre directorios temporales
// (DISCODRILO_SHARES_DIR / DISCODRILO_DATA_DIR, ADR 0017) con shares de prueba.
//
// Requisitos previos (ver README): `npm run build` en frontend/ y `cargo build`
// en la raíz. Devuelve el teardown que para el servidor y borra los temporales
// (arranque en support/servidor.ts).

import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SVG_WITH_SCRIPT, TEXT_CONTENT, pdf, png } from "./support/archivos";
import { DISKS, ROOT, SHARES, SHARES_DIR } from "./support/entorno";
import { startServer } from "./support/servidor";

function write(path: string, content: string | Buffer) {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, content);
}

/**
 * Discos y archivos de prueba. Montarlos no los comparte: se añaden después, con el
 * admin ya creado (`preparacion.setup.ts`). Las pruebas que modifican crean su propia
 * carpeta.
 */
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
  for (const { mount, folder } of Object.values(DISKS)) {
    mkdirSync(join(SHARES_DIR, mount, folder, "Verano"), { recursive: true });
    mkdirSync(join(SHARES_DIR, mount, "Vídeos"), { recursive: true });
  }

  // Symlink que sale del share: solo en Linux (en Windows crear symlinks pide privilegios).
  if (process.platform !== "win32") {
    const outside = join(ROOT, "fuera");
    mkdirSync(outside, { recursive: true });
    write(join(outside, "secreto.txt"), "no debe verse\n");
    mkdirSync(join(docs, "Enlaces"), { recursive: true });
    symlinkSync(outside, join(docs, "Enlaces", "fuera"));
  }
}

export default async function globalSetup() {
  return startServer(prepareShares);
}
