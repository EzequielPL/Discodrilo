import { fireEvent, screen } from "@testing-library/react";
import { dataRows, dir, file, page, SHARES, sizeVirtualizer } from "../../../tests/explorer";
import { mockApi, renderApp, userMe } from "../../../tests/utils";
import { blockStrayFileDrops } from "./fileDrop";

sizeVirtualizer();

/** DataTransfer mínimo de un arrastre: tipos y efecto (lo que miran los manejadores). */
function transfer(types: string[]) {
  return { types, dropEffect: "move", items: [], files: [] };
}

describe("soltar archivos fuera de una zona de subida", () => {
  let unblock: () => void;
  beforeEach(() => {
    unblock = blockStrayFileDrops();
  });
  afterEach(() => unblock());

  test("se cancela con el cursor de «no se puede soltar», sin tocar texto ni enlaces", () => {
    const files = transfer(["Files"]);
    // fireEvent devuelve false si algún manejador llamó a preventDefault.
    expect(fireEvent.dragOver(document.body, { dataTransfer: files })).toBe(false);
    expect(files.dropEffect).toBe("none");
    expect(fireEvent.drop(document.body, { dataTransfer: files })).toBe(false);

    // Texto o enlaces arrastrados (p. ej. a un campo): el navegador sigue a cargo.
    const text = transfer(["text/plain", "text/uri-list"]);
    expect(fireEvent.dragOver(document.body, { dataTransfer: text })).toBe(true);
    expect(text.dropEffect).toBe("move");
    expect(fireEvent.drop(document.body, { dataTransfer: text })).toBe(true);
  });

  test("al retirarlo, el navegador vuelve a decidir", () => {
    unblock();
    expect(fireEvent.dragOver(document.body, { dataTransfer: transfer(["Files"]) })).toBe(true);
    unblock = () => {};
  });

  function setup(route: string) {
    const mock = mockApi({
      "GET /me": { body: userMe },
      "GET /shares": { body: SHARES },
      "GET /shares/s1/entries": page([dir("Documentos"), file("informe.pdf")]),
      "GET /shares/s2/entries": page([dir("Documentos"), file("informe.pdf")]),
    });
    renderApp(route);
    return mock;
  }

  test("con «ver»: ni overlay ni subida, y la ruta no cambia", async () => {
    const { calls } = setup("/s/s2/");
    const [row] = await dataRows();
    const files = transfer(["Files"]);
    fireEvent.dragEnter(row!, { dataTransfer: files });
    expect(fireEvent.dragOver(row!, { dataTransfer: files })).toBe(false);
    expect(files.dropEffect).toBe("none");
    expect(screen.queryByTestId("overlay-arrastre")).not.toBeInTheDocument();
    expect(fireEvent.drop(row!, { dataTransfer: files })).toBe(false);
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/s\/s2\/$/);
    expect(calls.filter((call) => call.method !== "GET")).toEqual([]);
  });

  test("con «editar», el overlay sigue aceptando el arrastre como copia", async () => {
    setup("/s/s1/");
    const [row] = await dataRows();
    const files = transfer(["Files"]);
    fireEvent.dragEnter(row!, { dataTransfer: files });
    expect(screen.getByTestId("overlay-arrastre")).toBeInTheDocument();
    expect(fireEvent.dragOver(row!, { dataTransfer: files })).toBe(false);
    // El bloqueo no pisa el efecto que decidió el overlay.
    expect(files.dropEffect).toBe("copy");
  });
});
