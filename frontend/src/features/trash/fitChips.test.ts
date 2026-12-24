import { fitChips } from "./fitChips";

const row = { first: 50, widths: [100, 100, 100, 100], more: 60, gap: 10, selected: -1 };

test("si caben todas, salen todas y sin sitio para «más»", () => {
  expect(fitChips({ ...row, available: 490 })).toEqual([0, 1, 2, 3]);
});

test("si no caben, deja sitio para «más»", () => {
  expect(fitChips({ ...row, available: 489 })).toEqual([0, 1, 2]);
  expect(fitChips({ ...row, available: 340 })).toEqual([0, 1]);
  expect(fitChips({ ...row, available: 230 })).toEqual([0]);
  expect(fitChips({ ...row, available: 229 })).toEqual([]);
});

test("la elegida siempre sale, en el sitio de la última", () => {
  expect(fitChips({ ...row, available: 340, selected: 0 })).toEqual([0, 1]);
  expect(fitChips({ ...row, available: 340, selected: 3 })).toEqual([0, 3]);
  expect(fitChips({ ...row, available: 230, selected: 3 })).toEqual([3]);
  // Aunque no quepa entera.
  expect(fitChips({ ...row, available: 100, selected: 3 })).toEqual([3]);
  // Si es más ancha que las demás, desplaza a las que haga falta.
  expect(
    fitChips({ ...row, widths: [100, 100, 100, 180], available: 430, selected: 3 }),
  ).toEqual([0, 3]);
});

test("sin medidas (aún sin pintar) salen todas", () => {
  expect(
    fitChips({ available: 0, first: 0, widths: [0, 0], more: 0, gap: 10, selected: -1 }),
  ).toEqual([0, 1]);
});
