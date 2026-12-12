import {
  FIT_PADDING,
  MAX_CANVAS_PIXELS,
  MAX_FIT_WIDTH,
  MAX_SCALE,
  MIN_SCALE,
  canvasSize,
  clampScale,
  fitWidth,
} from "./pdfScale";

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

  test("ajustar al ancho: el disponible menos el margen, sin pasar de 900 px", () => {
    expect(MAX_FIT_WIDTH).toBe(900);
    expect(FIT_PADDING).toBe(32);
    // Escritorio ancho (1440 px): se limita; un A4 (595 pt) queda en ≈ 151 %, no 237 %.
    expect(fitWidth(1440)).toBe(900);
    expect(clampScale(fitWidth(1440) / 595)).toBeCloseTo(1.51, 2);
    // Justo en el límite y por debajo: el ancho disponible.
    expect(fitWidth(932)).toBe(900);
    expect(fitWidth(800)).toBe(768);
    // Móvil (390 px): se sigue ajustando al ancho.
    expect(fitWidth(390)).toBe(358);
    // Sin medir aún o con valores raros: un mínimo razonable.
    expect(fitWidth(0)).toBe(100);
    expect(fitWidth(Number.NaN)).toBe(100);
  });

  test("ajustar al ancho crece con la escala de escritorio (1rem = 20 px → ×1,25)", () => {
    // Como el zoom del navegador al 125 %: tope 1125 px y margen 40 px.
    expect(fitWidth(1920, 20)).toBe(1125);
    expect(fitWidth(1000, 20)).toBe(960);
    // 1rem = 18 px (112,5 %): tope 1012,5 px.
    expect(fitWidth(1920, 18)).toBe(1012.5);
    // Medida rara de 1rem: como la base.
    expect(fitWidth(1440, 0)).toBe(900);
  });

  test("ajustar al ancho respeta el zoom 25–400 % y el límite del canvas", () => {
    // Página muy estrecha (100 pt): 900 px serían 900 % → se queda en 400 %.
    expect(clampScale(fitWidth(1440) / 100)).toBe(MAX_SCALE);
    // Página enorme (A0 apaisado, 3370 pt) en móvil: no baja de 25 %.
    expect(clampScale(fitWidth(390) / 3370)).toBe(MIN_SCALE);
    // A4 ajustado a 900 px con densidad 3: dentro de 2^24 píxeles.
    const scale = clampScale(fitWidth(1440) / 595);
    const size = canvasSize(595 * scale, 842 * scale, 3);
    expect(size.width * size.height).toBeLessThanOrEqual(MAX_CANVAS_PIXELS);
    expect(size.cssWidth).toBe(900);
  });
});
