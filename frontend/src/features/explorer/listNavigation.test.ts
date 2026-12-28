import { isShown, moveTarget, type ListLayout } from "./listNavigation";

const PAGE = { lines: 2, rows: 10 };
/** 10 carpetas, 6 a la vista en líneas de 4, y 20 archivos. */
const FOLDED: ListLayout = { cards: 6, columns: 4, first: 10, end: 30 };
const TABLE: ListLayout = { cards: 0, columns: 4, first: 0, end: 30 };

const move = (key: string, index: number, layout = FOLDED) => moveTarget(key, index, layout, PAGE);

describe("teclado del listado", () => {
  test("entre tarjetas: por líneas y por columnas, sin salirse", () => {
    expect(move("ArrowRight", 0)).toBe(1);
    expect(move("ArrowRight", 3)).toBe(4);
    expect(move("ArrowRight", 5)).toBe(5);
    expect(move("ArrowLeft", 4)).toBe(3);
    expect(move("ArrowLeft", 0)).toBe(0);
    expect(move("ArrowDown", 1)).toBe(5);
    expect(move("ArrowUp", 5)).toBe(1);
    expect(move("ArrowUp", 2)).toBe(2);
    // Sin tarjeta debajo: la última de la línea a medias.
    expect(move("ArrowDown", 3)).toBe(5);
  });

  test("de las tarjetas a la tabla y vuelta, saltando las carpetas plegadas", () => {
    expect(move("ArrowDown", 4)).toBe(10);
    expect(move("ArrowUp", 10)).toBe(4);
    expect(move("Home", 20)).toBe(0);
    expect(move("End", 0)).toBe(29);
    expect([5, 6, 9, 10, 29, 30].map((index) => isShown(index, FOLDED))).toEqual([
      true,
      false,
      false,
      true,
      true,
      false,
    ]);
  });

  test("solo tarjetas: no hay tabla a la que bajar", () => {
    const only: ListLayout = { cards: 6, columns: 4, first: 6, end: 6 };
    expect(move("ArrowDown", 4, only)).toBe(4);
    expect(move("End", 0, only)).toBe(5);
  });

  test("carpetas en lista: arriba y abajo pasan a los archivos; izquierda y derecha, nada", () => {
    const list: ListLayout = { cards: 10, columns: 1, first: 10, end: 30 };
    const page = { lines: 4, rows: 4 };
    expect(moveTarget("ArrowDown", 3, list, page)).toBe(4);
    expect(moveTarget("ArrowDown", 9, list, page)).toBe(10);
    expect(moveTarget("ArrowUp", 10, list, page)).toBe(9);
    expect(moveTarget("PageDown", 7, list, page)).toBe(9);
    expect(moveTarget("PageUp", 2, list, page)).toBe(0);
    expect(moveTarget("ArrowRight", 3, list, page)).toBeNull();
    expect(moveTarget("ArrowLeft", 3, list, page)).toBeNull();
  });

  test("solo tabla: como una lista; izquierda y derecha no hacen nada", () => {
    expect(move("ArrowDown", 0, TABLE)).toBe(1);
    expect(move("ArrowUp", 0, TABLE)).toBe(0);
    expect(move("ArrowDown", 29, TABLE)).toBe(29);
    expect(move("PageDown", 25, TABLE)).toBe(29);
    expect(move("PageUp", 25, TABLE)).toBe(15);
    expect(move("ArrowLeft", 5, TABLE)).toBeNull();
    expect(move("ArrowRight", 12)).toBeNull();
    expect(move("x", 5, TABLE)).toBeNull();
  });
});
