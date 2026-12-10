import type { Entry } from "@/types/api";
import { kindLabel, sizeText } from "./describe";
import { arrivalFocus, crumbs, explorerHref, parentPath, pathFromPathname } from "./paths";

describe("rutas del explorador", () => {
  test("codifica cada segmento y lo decodifica al leer", () => {
    const href = explorerHref("s 1", "Fotos/50% #2?/año");
    expect(href).toBe("/s/s%201/Fotos/50%25%20%232%3F/a%C3%B1o");
    expect(pathFromPathname(href)).toBe("Fotos/50% #2?/año");
    expect(explorerHref("s1")).toBe("/s/s1/");
    expect(pathFromPathname("/s/s1/")).toBe("");
    expect(pathFromPathname("/s/s1/a//b/")).toBe("a/b");
  });

  test("migas y carpeta padre", () => {
    expect(crumbs("a/b/c")).toEqual([
      { name: "a", path: "a" },
      { name: "b", path: "a/b" },
      { name: "c", path: "a/b/c" },
    ]);
    expect(crumbs("")).toEqual([]);
    expect(parentPath("a/b/c")).toBe("a/b");
    expect(parentPath("a")).toBe("");
  });
});

describe("tipo y tamaño", () => {
  const base: Entry = {
    name: "x",
    path: "x",
    kind: "file",
    size: 10,
    modified: null,
    mime: null,
    symlink: false,
    disabled: false,
  };

  test.each<[Partial<Entry>, string]>([
    [{ kind: "dir" }, "Carpeta"],
    [{ disabled: true, kind: "other" }, "Enlace no disponible"],
    [{ mime: "image/png" }, "Imagen"],
    [{ mime: "application/pdf" }, "PDF"],
    [{ mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }, "Hoja de cálculo"],
    [{ mime: "application/octet-stream", name: "disco.iso" }, "Archivo ISO"],
    [{ mime: null, name: "LEEME" }, "Archivo"],
  ])("%o → %s", (extra, label) => {
    expect(kindLabel({ ...base, ...extra })).toBe(label);
  });

  test("las carpetas no muestran tamaño", () => {
    expect(sizeText({ ...base, kind: "dir", size: null })).toBe("—");
    expect(sizeText({ ...base, size: 1024 })).toBe("1 KB");
  });
});

describe("foco al llegar a una carpeta", () => {
  test("al entrar, la primera fila; al volver, la carpeta de la que se viene", () => {
    expect(arrivalFocus("", "Fotos")).toEqual({ kind: "first" });
    expect(arrivalFocus("a", "a/b/c")).toEqual({ kind: "first" });
    expect(arrivalFocus("Fotos", "")).toEqual({ kind: "entry", path: "Fotos" });
    expect(arrivalFocus("a/b/c", "a")).toEqual({ kind: "entry", path: "a/b" });
    // Hermanas, la misma carpeta o prefijos de nombre: nada.
    expect(arrivalFocus("a/b", "a/c")).toBeNull();
    expect(arrivalFocus("a", "a")).toBeNull();
    expect(arrivalFocus("Fotos 2", "Fotos")).toBeNull();
  });
});
