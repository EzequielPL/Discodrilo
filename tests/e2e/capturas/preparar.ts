// Datos de ejemplo verosímiles para las capturas del README: shares «Películas»,
// «Documentos» y «Fotos» con nombres realistas (ninguno es un dato personal real).
// Los archivos son pequeños; las imágenes y los PDF se generan aquí.

import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pdf, pngImage } from "../support/archivos";
import { SHARES_DIR } from "../support/entorno";
import { startServer } from "../support/servidor";

export const CAPTURE_SHARES = { peliculas: "Películas", documentos: "Documentos", fotos: "Fotos" } as const;

/** Se añade entero y, aparte, una de sus carpetas. */
export const DISK = "Disco E";
export const DISK_FOLDER = "Trabajo";

/** Bytes de relleno deterministas (no comprimibles a simple vista) de `size` bytes. */
function filler(size: number, seed: number): Buffer {
  const out = Buffer.alloc(size);
  let x = seed * 2654435761;
  for (let i = 0; i < size; i++) {
    x = (x * 1103515245 + 12345) >>> 0;
    out[i] = x >>> 24;
  }
  return out;
}

let clock = Date.UTC(2026, 10, 28, 10, 0);

/** Escribe un archivo con una fecha de modificación verosímil (días atrás). */
function put(path: string, content: string | Buffer, daysAgo: number) {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, content);
  const when = new Date(clock - daysAgo * 86_400_000 - (path.length % 17) * 3_600_000);
  utimesSync(path, when, when);
}

function folder(path: string, daysAgo: number) {
  mkdirSync(path, { recursive: true });
  const when = new Date(clock - daysAgo * 86_400_000);
  utimesSync(path, when, when);
}

type Rgb = [number, number, number];
const mix = (a: Rgb, b: Rgb, t: number): Rgb =>
  [0, 1, 2].map((i) => Math.round(a[i]! + (b[i]! - a[i]!) * Math.min(1, Math.max(0, t)))) as Rgb;

/** Paisaje sencillo: cielo en degradado, sol, montañas y agua. */
export function landscape(
  width: number,
  height: number,
  colors: { skyTop: Rgb; skyBottom: Rgb; sun: Rgb; mountain: Rgb; water: Rgb },
  seed = 1,
): Buffer {
  const horizon = Math.round(height * 0.68);
  const sunX = width * (0.3 + 0.4 * ((seed * 37) % 10) / 10);
  const sunY = height * 0.42;
  const sunR = height * 0.11;
  return pngImage(width, height, (x, y) => {
    const ridge =
      horizon -
      height * (0.12 + 0.07 * Math.sin(x / (width / (5 + seed)) + seed) + 0.04 * Math.sin(x / (width / 17)));
    if (y >= horizon) {
      const band = Math.floor((y - horizon) / 6) % 2 === 0 ? 0 : 0.08;
      return mix(colors.water, colors.skyBottom, 0.25 + band - ((y - horizon) / (height - horizon)) * 0.25);
    }
    if (y >= ridge) return mix(colors.mountain, colors.skyBottom, ((horizon - y) / height) * 0.6);
    const d = Math.hypot(x - sunX, y - sunY);
    if (d < sunR) return colors.sun;
    const sky = mix(colors.skyTop, colors.skyBottom, y / horizon);
    return d < sunR * 2.2 ? mix(colors.sun, sky, (d - sunR) / (sunR * 1.2)) : sky;
  });
}

export const PHOTOS: { name: string; daysAgo: number; colors: Parameters<typeof landscape>[2] }[] = [
  {
    name: "Atardecer en Cádiz.png",
    daysAgo: 12,
    colors: { skyTop: [44, 62, 120], skyBottom: [250, 160, 90], sun: [255, 226, 150], mountain: [70, 50, 80], water: [40, 70, 110] },
  },
  {
    name: "Lagos de Covadonga.png",
    daysAgo: 95,
    colors: { skyTop: [90, 150, 210], skyBottom: [200, 225, 240], sun: [255, 250, 225], mountain: [52, 98, 70], water: [50, 110, 120] },
  },
  {
    name: "Picos nevados.png",
    daysAgo: 300,
    colors: { skyTop: [60, 100, 170], skyBottom: [215, 230, 245], sun: [255, 255, 240], mountain: [225, 232, 240], water: [80, 110, 140] },
  },
  {
    name: "Noche en la Alhambra.png",
    daysAgo: 410,
    colors: { skyTop: [12, 18, 45], skyBottom: [60, 50, 110], sun: [240, 236, 210], mountain: [30, 25, 40], water: [25, 30, 60] },
  },
];

function prepareShares() {
  clock = Date.UTC(2026, 10, 28, 10, 0);

  // Películas: carpetas por colección y subtítulos (los vídeos reales no caben aquí).
  const movies = join(SHARES_DIR, CAPTURE_SHARES.peliculas);
  folder(movies, 2);
  for (const [name, days] of [
    ["Cine español", 20],
    ["Clásicos", 140],
    ["Documentales", 64],
    ["Animación", 33],
  ] as const)
    folder(join(movies, name), days);
  put(join(movies, "Cine español", "El laberinto del fauno (2006).srt"), filler(88_000, 1), 21);
  put(join(movies, "Cine español", "Mar adentro (2004).srt"), filler(94_000, 2), 22);

  // Documentos: papeles de casa y trabajo.
  const docs = join(SHARES_DIR, CAPTURE_SHARES.documentos);
  folder(docs, 1);
  for (const [name, days] of [
    ["Facturas 2026", 3],
    ["Hogar", 18],
    ["Trabajo", 6],
    ["Viajes", 1],
  ] as const)
    folder(join(docs, name), days);
  put(join(docs, "Contrato de alquiler.pdf"), Buffer.concat([pdf("Contrato de alquiler"), filler(412_000, 7)]), 210);
  put(join(docs, "Declaración de la renta 2025.pdf"), Buffer.concat([pdf("Renta 2025"), filler(310_000, 3)]), 160);
  put(join(docs, "Presupuesto reforma cocina.xlsx"), filler(48_211, 4), 9);
  put(join(docs, "Seguro del coche 2026.pdf"), Buffer.concat([pdf("Poliza de seguro"), filler(184_000, 5)]), 45);
  put(join(docs, "Lista de la compra.txt"), "Pan\nLeche\nTomates\nAceite de oliva\nCafé\n", 0.2);
  put(
    join(docs, "Notas reunión de vecinos.md"),
    "# Reunión de vecinos\n\n- Cambio de la puerta del garaje\n- Revisión del ascensor en enero\n",
    4,
  );
  put(join(docs, "Borrador presupuesto antiguo.xlsx"), filler(36_000, 6), 70);
  put(join(docs, "Captura de pantalla 2026-03-14.png"), landscape(320, 200, PHOTOS[1]!.colors, 3), 260);
  put(join(docs, "Facturas 2026", "Factura luz noviembre.pdf"), pdf("Factura"), 3);
  put(join(docs, "Viajes", "Reserva hotel Sevilla.pdf"), Buffer.concat([pdf("Reserva"), filler(96_000, 8)]), 1);
  folder(join(docs, "Facturas 2024"), 400);
  put(join(docs, "Facturas 2024", "Factura agua marzo.pdf"), pdf("Factura"), 400);

  // Fotos: paisajes generados.
  const photos = join(SHARES_DIR, CAPTURE_SHARES.fotos);
  folder(photos, 5);
  folder(join(photos, "Vacaciones Asturias 2026"), 95);
  folder(join(photos, "Cumpleaños de Lucía"), 52);
  PHOTOS.forEach((photo, index) =>
    put(join(photos, photo.name), landscape(1200, 800, photo.colors, index + 1), photo.daysAgo),
  );

  // Disco E: solo se ven sus carpetas, al elegir cuál añadir.
  for (const name of ["Copias", "Familia", "Música", DISK_FOLDER, "Vídeos"])
    folder(join(SHARES_DIR, DISK, name), 30);
  for (const name of ["Fotos escaneadas", "Recetas"])
    folder(join(SHARES_DIR, DISK, "Familia", name), 30);
}

export default async function preparar() {
  return startServer(prepareShares);
}
