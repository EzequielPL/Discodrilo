import { collectDropped, fromFileList, isExcludedName, isExcludedPath, uploadPath } from "./files";

function withRelativePath(file: File, relativePath: string): File {
  Object.defineProperty(file, "webkitRelativePath", { value: relativePath });
  return file;
}

describe("exclusión de nombres", () => {
  test.each([".DS_Store", ".ds_store", "Thumbs.db", "THUMBS.DB", "desktop.ini", "Desktop.INI", "._foto.jpg", ".git", ".oculto"])(
    "%s se excluye",
    (name) => expect(isExcludedName(name)).toBe(true),
  );

  test.each(["foto.jpg", "thumbs.db.txt", "mi desktop.ini", "a._b", "informe.pdf"])(
    "%s se sube",
    (name) => expect(isExcludedName(name)).toBe(false),
  );

  test("cualquier componente oculto excluye la ruta", () => {
    expect(isExcludedPath("Viaje/.cache/a.jpg")).toBe(true);
    expect(isExcludedPath("Viaje/2024/._a.jpg")).toBe(true);
    expect(isExcludedPath("Viaje/2024/a.jpg")).toBe(false);
  });
});

describe("rutas de destino", () => {
  test("carpeta actual + ruta relativa, sin / inicial", () => {
    expect(uploadPath("", "a.pdf")).toBe("a.pdf");
    expect(uploadPath("Documentos", "a.pdf")).toBe("Documentos/a.pdf");
    expect(uploadPath("Documentos/2024", "Viaje/fotos/b.jpg")).toBe("Documentos/2024/Viaje/fotos/b.jpg");
    expect(uploadPath("/Documentos/", "/Viaje//b.jpg")).toBe("Documentos/Viaje/b.jpg");
  });

  test("fromFileList usa webkitRelativePath en carpetas y descarta excluidos", () => {
    const picked = fromFileList([
      withRelativePath(new File(["a"], "a.jpg"), "Viaje/a.jpg"),
      withRelativePath(new File(["b"], ".DS_Store"), "Viaje/.DS_Store"),
      withRelativePath(new File(["c"], "c.jpg"), "Viaje/.oculta/c.jpg"),
      new File(["d"], "suelto.txt"),
    ]);
    expect(picked.files.map((item) => item.relativePath)).toEqual(["Viaje/a.jpg", "suelto.txt"]);
    expect(picked.excluded).toBe(2);
  });
});

describe("arrastrar carpetas", () => {
  function fileEntry(name: string): FileSystemEntry {
    return {
      name,
      isFile: true,
      isDirectory: false,
      file: (resolve: (file: File) => void) => resolve(new File([name], name)),
    } as unknown as FileSystemEntry;
  }

  function dirEntry(name: string, children: FileSystemEntry[]): FileSystemEntry {
    return {
      name,
      isFile: false,
      isDirectory: true,
      createReader: () => {
        // readEntries devuelve por tandas: primero una, luego el resto y al final vacío.
        const batches = [children.slice(0, 1), children.slice(1), []];
        return { readEntries: (resolve: (entries: FileSystemEntry[]) => void) => resolve(batches.shift() ?? []) };
      },
    } as unknown as FileSystemEntry;
  }

  test("recorre subcarpetas por tandas y no entra en las ocultas", async () => {
    const picked = await collectDropped([
      dirEntry("Viaje", [
        fileEntry("a.jpg"),
        fileEntry("Thumbs.db"),
        dirEntry("2024", [fileEntry("b.jpg")]),
        dirEntry(".git", [fileEntry("config")]),
      ]),
      fileEntry("suelto.txt"),
    ]);
    expect(picked.files.map((item) => item.relativePath)).toEqual([
      "Viaje/a.jpg",
      "Viaje/2024/b.jpg",
      "suelto.txt",
    ]);
    expect(picked.excluded).toBe(2);
  });
});
