/** Cuánto falta de una foto: nada, una parte o todo lo que se podía ver. */
export type ImageDamage = "none" | "partial" | "blank";

const SAMPLES = 16;

/**
 * El navegador da por buena una foto cortada (evento `load`) y deja transparente lo que
 * falta. Un JPEG no tiene transparencia, así que basta con buscarla: en toda la imagen,
 * reducida, y en sus cuatro bordes, porque al recortar o girar la foto lo que falta puede
 * estar en cualquiera (ADR 0027 §159).
 */
export function jpegDamage(image: HTMLImageElement): ImageDamage {
  const { naturalWidth: width, naturalHeight: height } = image;
  const canvas = document.createElement("canvas");
  canvas.width = SAMPLES;
  // La imagen, los bordes y una línea opaca de control.
  canvas.height = SAMPLES + 5;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context || width === 0 || height === 0) return "none";
  context.drawImage(image, 0, 0, SAMPLES, SAMPLES);
  const edges = [
    [0, 0, width, 1],
    [0, height - 1, width, 1],
    [0, 0, 1, height],
    [width - 1, 0, 1, height],
  ] as const;
  edges.forEach(([x, y, w, h], index) => {
    context.drawImage(image, x, y, w, h, 0, SAMPLES + index, SAMPLES, 1);
  });
  context.fillRect(0, SAMPLES + edges.length, SAMPLES, 1);

  const { data } = context.getImageData(0, 0, SAMPLES, canvas.height);
  const alpha = Array.from({ length: data.length / 4 }, (_, index) => data[index * 4 + 3]);
  const control = alpha.splice(-SAMPLES);
  // Algunos navegadores falsean lo leído de un canvas por privacidad: no se puede saber.
  if (control.some((value) => value !== 255)) return "none";
  if (alpha.every((value) => value === 0)) return "blank";
  return alpha.some((value) => value !== 255) ? "partial" : "none";
}

/**
 * Si el archivo es de verdad un JPEG (un PNG o un WebP con extensión `.jpg` sí tiene
 * transparencia) y no acaba con su marca de fin. Una foto entera casi siempre la lleva, así
 * que esto evita examinarla: son dos bytes, y leer sus píxeles bloquea la página.
 */
export async function isUnfinishedJpeg(url: string): Promise<boolean> {
  const bytes = async (range: string) => {
    const response = await fetch(url, {
      credentials: "same-origin",
      headers: { Range: `bytes=${range}` },
    });
    // Sin 206 llegaría el archivo entero.
    if (response.status !== 206) throw new Error("sin rango");
    return new Uint8Array(await response.arrayBuffer());
  };
  try {
    const end = await bytes("-2");
    if (end[0] === 0xff && end[1] === 0xd9) return false;
    const start = await bytes("0-2");
    return start[0] === 0xff && start[1] === 0xd8 && start[2] === 0xff;
  } catch {
    return false;
  }
}
