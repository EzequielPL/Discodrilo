import {
  anchorAt,
  currentPage,
  pageLayout,
  scrollTopFor,
  topForAnchor,
  visibleRange,
} from "./pdfLayout";

// Tres A4 (595 × 842 pt) a 1,5 × con 16 px de margen y 12 de hueco, y una apaisada.
const A4 = { width: 595, height: 842 };
const layout = pageLayout([A4, A4, { width: 842, height: 595 }, A4], 1.5, 16, 12);

test("coloca las páginas con margen y hueco, redondeando como el canvas", () => {
  expect(layout.widths).toEqual([892, 892, 1263, 892]);
  expect(layout.heights).toEqual([1263, 1263, 892, 1263]);
  expect(layout.tops).toEqual([16, 1291, 2566, 3470]);
  expect(layout.total).toBe(3470 + 1263 + 16);
  expect(pageLayout([], 1, 16, 12)).toMatchObject({ tops: [], total: 32 });
});

test("páginas visibles en la ventana", () => {
  expect(visibleRange(layout, 0, 800)).toEqual({ first: 1, last: 1 });
  expect(visibleRange(layout, 1000, 800)).toEqual({ first: 1, last: 2 });
  // En el hueco entre la 1 y la 2: la primera visible es la 2.
  expect(visibleRange(layout, 1282, 800)).toEqual({ first: 2, last: 2 });
  expect(visibleRange(layout, 2000, 2000)).toEqual({ first: 2, last: 4 });
  expect(visibleRange(pageLayout([], 1, 0, 0), 0, 100)).toEqual({ first: 1, last: 1 });
});

test("página actual: la que más ocupa (empate, la de arriba) y la última al final", () => {
  expect(currentPage(layout, 0, 800)).toBe(1);
  // 679 px de la 1 frente a 109 de la 2; luego 279 frente a 509.
  expect(currentPage(layout, 600, 800)).toBe(1);
  expect(currentPage(layout, 1000, 800)).toBe(2);
  // Ventana enorme con todas a la vista: la de arriba.
  expect(currentPage(pageLayout([A4, A4, A4], 0.25, 16, 12), 0, 2000)).toBe(1);
  // Al final, la última aunque la anterior ocupe más.
  const small = pageLayout([A4, A4, { width: 595, height: 100 }], 1, 16, 12);
  expect(currentPage(small, small.total - 900, 900)).toBe(3);
});

test("salto a una página: arriba con el hueco encima; la primera, desde el principio", () => {
  expect(scrollTopFor(layout, 1)).toBe(0);
  expect(scrollTopFor(layout, 2)).toBe(1291 - 12);
  expect(scrollTopFor(layout, 99)).toBe(3470 - 12);
  expect(scrollTopFor(pageLayout([], 1, 16, 12), 1)).toBe(0);
});

test("el punto de lectura se conserva al cambiar la disposición", () => {
  const anchor = anchorAt(layout, 1291 + 631);
  expect(anchor).toEqual({ index: 1, fraction: 631 / 1275 });
  const zoomed = pageLayout([A4, A4, { width: 842, height: 595 }, A4], 3, 16, 12);
  // Misma fracción de la página 2 en la nueva escala.
  expect(topForAnchor(zoomed, anchor)).toBeCloseTo(zoomed.tops[1]! + (631 / 1275) * (2526 + 12));
  expect(anchorAt(layout, 0)).toBeNull();
  expect(topForAnchor(zoomed, null)).toBe(0);
});
