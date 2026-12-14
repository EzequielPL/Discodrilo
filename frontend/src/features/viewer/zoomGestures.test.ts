import { nextStep, parsePercent, previousStep } from "./ZoomControls";
import { pinchDistance, scrollForZoom, wheelZoomFactor } from "./zoomGestures";

describe("Visor › zoom con gestos", () => {
  test("un clic de rueda con Ctrl amplía o reduce ×1,25; el trackpad, poco a poco", () => {
    expect(wheelZoomFactor(-100)).toBeCloseTo(1.25);
    expect(wheelZoomFactor(100)).toBeCloseTo(0.8);
    expect(wheelZoomFactor(-3)).toBeGreaterThan(1);
    expect(wheelZoomFactor(-3)).toBeLessThan(1.03);
    // En líneas (Firefox): 3 líneas = 48 px, también un paso.
    expect(wheelZoomFactor(-3, 1)).toBeCloseTo(1.25);
    expect(wheelZoomFactor(0)).toBe(1);
    expect(wheelZoomFactor(Number.NaN)).toBe(1);
  });

  test("distancia del pellizco", () => {
    expect(pinchDistance({ clientX: 0, clientY: 0 }, { clientX: 3, clientY: 4 })).toBe(5);
  });

  test("el punto del gesto se queda bajo el cursor", () => {
    // Contenido de 2000 px en un contenedor de 1000, desplazado 500: el cursor en
    // 100 señala el px 600 (400 a la izquierda del centro). Al doble (4000 px),
    // queda 800 a la izquierda del centro (px 1200) → desplazamiento 1100.
    expect(scrollForZoom(500, 2000, 4000, 100, 2)).toBe(1100);
    // Si cabía (contenido = contenedor, centrado), el centro sigue en el centro.
    expect(scrollForZoom(0, 1000, 2000, 500, 2)).toBe(500);
  });

  test("pasos de 10 puntos y porcentaje escrito", () => {
    expect(nextStep(100, 10)).toBe(110);
    expect(nextStep(115, 10)).toBe(120);
    expect(previousStep(110, 10)).toBe(100);
    expect(previousStep(115, 10)).toBe(110);
    expect(parsePercent("125")).toBe(125);
    expect(parsePercent(" 125 % ")).toBe(125);
    expect(parsePercent("62,5")).toBe(62.5);
    expect(parsePercent("0")).toBeNull();
    expect(parsePercent("abc")).toBeNull();
    expect(parsePercent("")).toBeNull();
  });
});
