import { safeNext } from "./safeNext";

describe("safeNext", () => {
  test.each([
    ["/", "/"],
    ["/cuenta", "/cuenta"],
    ["/admin/usuarios/42?tab=permisos#matriz", "/admin/usuarios/42?tab=permisos#matriz"],
  ])("acepta la ruta interna %s", (raw, expected) => {
    expect(safeNext(raw)).toBe(expected);
  });

  test.each([
    [null],
    [undefined],
    [""],
    ["cuenta"],
    ["//evil.example"],
    ["//evil.example/cuenta"],
    ["/\\evil.example"],
    ["https://evil.example/"],
    ["javascript:alert(1)"],
    ["/\t/evil.example"],
    ["/\n/evil.example"],
    [" /cuenta"],
    ["/login"],
    ["/bienvenida?next=/cuenta"],
  ])("rechaza %j y devuelve /", (raw) => {
    expect(safeNext(raw)).toBe("/");
  });
});
