import { MAX_CANVAS_PIXELS, MAX_SCALE, MIN_SCALE, canvasSize, clampScale } from "./pdfScale";

describe("Visor › escala del PDF", () => {
  test("el zoom se acota a 0,25–4", () => {
    expect(MIN_SCALE).toBe(0.25);
    expect(MAX_SCALE).toBe(4);
    expect(clampScale(0.01)).toBe(0.25);
    expect(clampScale(1.5)).toBe(1.5);
    expect(clampScale(12)).toBe(4);
    expect(clampScale(Number.NaN)).toBe(1);
    expect(clampScale(Number.POSITIVE_INFINITY)).toBe(1);
  });

  test("dentro del límite el canvas usa devicePixelRatio completo", () => {
    expect(canvasSize(600.7, 800.2, 2)).toEqual({
      width: 1201,
      height: 1600,
      cssWidth: 600,
      cssHeight: 800,
      ratio: 2,
    });
    expect(canvasSize(100, 50, 0)).toMatchObject({ width: 100, height: 50, ratio: 1 });
  });

  test("por encima de 2^24 píxeles se reduce la resolución, no el tamaño CSS", () => {
    expect(MAX_CANVAS_PIXELS).toBe(16_777_216);
    // A4 (595×842 pt) al 400 % en una pantalla de densidad 3.
    const size = canvasSize(2380, 3368, 3);
    expect(size.cssWidth).toBe(2380);
    expect(size.cssHeight).toBe(3368);
    expect(size.ratio).toBeLessThan(3);
    expect(size.width * size.height).toBeLessThanOrEqual(MAX_CANVAS_PIXELS);
    // Se aprovecha casi todo el presupuesto.
    expect(size.width * size.height).toBeGreaterThan(MAX_CANVAS_PIXELS * 0.99);
    // Con un límite pequeño, la resolución puede quedar por debajo de 1.
    const small = canvasSize(1000, 1000, 2, 250_000);
    expect(small).toMatchObject({ width: 500, height: 500, cssWidth: 1000, ratio: 0.5 });
  });
});
