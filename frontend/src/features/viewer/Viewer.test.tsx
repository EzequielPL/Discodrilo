import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { Entry } from "@/types/api";
import { row, share } from "../../../tests/explorer";
import { apiError, mockApi, renderApp, userMe, type MockReply } from "../../../tests/utils";
import { pdfErrorMessage } from "./pdfErrors";
import type { PdfDocument, PdfLoad, ScaleRequest } from "./pdfjs";
import { canScrollHorizontally } from "./scroll";
import { decodeText } from "./decodeText";
import { jpegDamage } from "./imageDamage";
import { extensionOf, previewKind } from "./types";

// jsdom no tiene canvas ni worker: pdf.js se sustituye por un doble controlable.
const pdfMock = vi.hoisted(() => ({ loadPdf: vi.fn<(url: string) => PdfLoad>() }));
vi.mock("./pdfjs", () => pdfMock);

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get: () => 800,
  });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get: () => 1000,
  });
});

afterAll(() => {
  Reflect.deleteProperty(HTMLElement.prototype, "clientHeight");
  Reflect.deleteProperty(HTMLElement.prototype, "clientWidth");
});

const SHARES = {
  shares: [share("s1", "peliculas", { access: "view" })],
};

function file(path: string, extra: Partial<Entry> = {}): Entry {
  const name = path.split("/").at(-1) ?? path;
  return {
    name,
    path,
    kind: "file",
    size: 1024,
    modified: "2026-03-14T10:30:00Z",
    mime: null,
    symlink: false,
    disabled: false,
    ...extra,
  };
}

const dir = (path: string) => file(path, { kind: "dir", size: null });
const broken = (path: string) => file(path, { kind: "other", symlink: true, disabled: true });

function page(entries: Entry[], next: string | null = null, total = entries.length): MockReply {
  const folders = entries.filter((entry) => entry.kind === "dir").length;
  return { body: { path: "", entries, next_cursor: next, total, folders } };
}

const ROOT = [
  dir("Carpeta"),
  file("a.txt"),
  file("b.png"),
  broken("roto.png"),
  file("c.svg"),
  file("d.zip"),
  file("e.pdf"),
];

function setup(route: string, routes: Parameters<typeof mockApi>[0] = {}) {
  const mock = mockApi({
    "GET /me": { body: userMe },
    "GET /shares": { body: SHARES },
    "GET /shares/s1/entries": page(ROOT),
    ...routes,
  });
  return { ...mock, ...renderApp(route) };
}

function location() {
  return screen.getByTestId("location").textContent;
}

function captureDownloads() {
  const urls: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    urls.push(this.getAttribute("href") ?? "");
  });
  return urls;
}

async function viewer(name?: string) {
  return screen.findByRole("dialog", name ? { name } : undefined);
}

function previewCalls(calls: ReturnType<typeof mockApi>["calls"]) {
  return calls.filter((call) => call.path.endsWith("/preview"));
}

describe("Visor › tipo por extensión", () => {
  test("imagen, PDF y texto sin distinguir mayúsculas", () => {
    expect(previewKind("FOTO.JPG")).toBe("image");
    expect(previewKind("logo.Svg")).toBe("image");
    expect(previewKind("icono.ico")).toBe("image");
    expect(previewKind("Informe.PDF")).toBe("pdf");
    expect(previewKind("Main.RS")).toBe("text");
    expect(previewKind("pagina.html")).toBe("text");
    expect(previewKind("copia.tar.txt")).toBe("text");
    expect(previewKind("app.dockerfile")).toBe("text");
  });

  test("sin extensión o con tipos no admitidos → null", () => {
    for (const name of [
      "sin-extension",
      "Dockerfile",
      ".gitignore",
      ".txt",
      "punto.",
      "",
      "a.exe",
      "a.mp4",
      "a.docx",
      "a.tiff",
      "a.txt ",
      "foto.png.exe",
    ]) {
      expect(previewKind(name)).toBeNull();
    }
    expect(extensionOf("A.B.JPEG")).toBe("jpeg");
  });

  test("los textos de Windows se leen con sus acentos; el BOM no se ve", () => {
    const decode = (...bytes: number[]) => decodeText(new Uint8Array(bytes).buffer);
    // Windows-1252: «año €».
    expect(decode(0x61, 0xf1, 0x6f, 0x20, 0x80)).toBe("año €");
    // UTF-16 con BOM, en los dos sentidos: «Texto Unicode» de Excel.
    expect(decode(0xff, 0xfe, 0x61, 0, 0xf1, 0, 0x6f, 0)).toBe("año");
    expect(decode(0xfe, 0xff, 0, 0x61, 0, 0xf1, 0, 0x6f)).toBe("año");
    expect(decode(0xef, 0xbb, 0xbf, 0x61, 0xc3, 0xb1, 0x6f)).toBe("año");
    expect(decode()).toBe("");
  });

  test("un UTF-8 con algún byte dañado sigue siendo UTF-8, con sustitución", () => {
    const text = new TextEncoder().encode("canción, año, ñandú");
    expect(decodeText(new Uint8Array([...text, 0xff, 0x21]).buffer)).toBe("canción, año, ñandú\uFFFD!");
    // Con bytes NUL es un binario con extensión de texto: no se adivina.
    expect(decodeText(new Uint8Array([0x61, 0, 0xf1]).buffer)).toBe("a\0\uFFFD");
  });

  test("mensajes de error de pdf.js", () => {
    expect(pdfErrorMessage({ name: "PasswordException" })).toMatch(/contraseña/);
    expect(pdfErrorMessage({ name: "InvalidPDFException" })).toMatch(/dañado/);
    expect(pdfErrorMessage({ name: "ResponseException", status: 404 })).toMatch(/No se encontró/);
    expect(pdfErrorMessage(new Error("x"))).toBe("No se pudo mostrar el PDF.");
  });
});

describe("Visor › apertura y URL", () => {
  test("doble clic abre el visor, enfoca «Cerrar» y al cerrar vuelve el foco a la fila", async () => {
    setup("/s/s1/");
    fireEvent.doubleClick(await row("b.png"));
    const dialog = await viewer("b.png");
    expect(location()).toBe("/s/s1/?ver=b.png");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(within(dialog).getByRole("button", { name: "Cerrar visor" })).toHaveFocus();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cerrar visor" }));
    await waitFor(() => expect(location()).toBe("/s/s1/"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(async () => expect(await row("b.png")).toHaveFocus());
  });

  test("el segundo clic del doble clic que lo abrió no pulsa nada en él", async () => {
    setup("/s/s1/");
    fireEvent.click(within(await row("b.png")).getByText("b.png"), { detail: 1 });
    const close = within(await viewer("b.png")).getByRole("button", { name: "Cerrar visor" });
    fireEvent.click(close, { detail: 2 });
    fireEvent.doubleClick(close, { detail: 2 });
    expect(location()).toBe("/s/s1/?ver=b.png");
    fireEvent.click(close, { detail: 1 });
    await waitFor(() => expect(location()).toBe("/s/s1/"));
  });

  test("Intro sobre la fila abre el visor", async () => {
    setup("/s/s1/");
    const target = await row("a.txt");
    act(() => target.focus());
    fireEvent.keyDown(target, { key: "Enter" });
    await waitFor(() => expect(location()).toBe("/s/s1/?ver=a.txt"));
  });

  test("enlace directo con ?ver: imagen en <img> con la URL de preview", async () => {
    setup("/s/s1/?ver=b.png");
    const dialog = await viewer("b.png");
    const img = within(dialog).getByRole("img", { name: "b.png" });
    expect(img.tagName).toBe("IMG");
    expect(img).toHaveAttribute("src", "/api/v1/shares/s1/preview?path=b.png");
    expect(within(dialog).getByRole("status")).toHaveTextContent("Cargando imagen…");
    fireEvent.load(img);
    expect(within(dialog).queryByText("Cargando imagen…")).not.toBeInTheDocument();
    // Escape sin entrada propia en el historial: se quita el parámetro.
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(location()).toBe("/s/s1/"));
  });

  test("SVG también con <img>, nunca inline, <object> ni <iframe>", async () => {
    setup("/s/s1/?ver=c.svg");
    const dialog = await viewer("c.svg");
    expect(within(dialog).getByRole("img", { name: "c.svg" }).tagName).toBe("IMG");
    expect(dialog.querySelector("svg:not([aria-hidden]), object, iframe, embed")).toBeNull();
  });

  test("imagen que no carga: aviso y descarga", async () => {
    const downloads = captureDownloads();
    setup("/s/s1/?ver=b.png");
    const dialog = await viewer("b.png");
    fireEvent.error(within(dialog).getByRole("img"));
    const alert = within(dialog).getByRole("alert");
    expect(alert).toHaveTextContent("No se pudo mostrar la imagen");
    fireEvent.click(within(alert).getByRole("button", { name: "Descargar" }));
    await waitFor(() => expect(downloads).toEqual(["/api/v1/shares/s1/download?path=b.png"]));
  });

  test("«Cargando imagen…» sigue hasta que la foto está decodificada", async () => {
    setup("/s/s1/?ver=b.png");
    const dialog = await viewer("b.png");
    const img = within(dialog).getByRole<HTMLImageElement>("img", { name: "b.png" });
    Object.defineProperty(img, "naturalWidth", { configurable: true, value: 4000 });
    Object.defineProperty(img, "naturalHeight", { configurable: true, value: 3000 });
    let decoded: (() => void) | undefined;
    img.decode = () => new Promise<void>((resolve) => (decoded = resolve));
    fireEvent.load(img);
    expect(within(dialog).getByText("Cargando imagen…")).toBeInTheDocument();
    await waitFor(() => expect(decoded).toBeDefined());
    decoded?.();
    await waitFor(() =>
      expect(within(dialog).queryByText("Cargando imagen…")).not.toBeInTheDocument(),
    );
  });

  describe("foto dañada", () => {
    /** Canvas de mentira: `alpha(i)` es la opacidad del píxel i de los 16 × 21. */
    function stubCanvas(alpha: (index: number) => number) {
      const data = new Uint8ClampedArray(16 * 21 * 4);
      for (let i = 0; i < 16 * 21; i++) data[i * 4 + 3] = alpha(i);
      const context = { drawImage: vi.fn(), fillRect: vi.fn(), getImageData: () => ({ data }) };
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as never);
    }
    const CONTROL = 16 * 20;
    /** Falta la mitad de abajo. */
    const half = (i: number) => (i < 16 * 8 || i >= CONTROL ? 255 : 0);
    const nothing = (i: number) => (i >= CONTROL ? 255 : 0);

    async function openPhoto(signature: number[], end = [0x12, 0x34]) {
      const { calls } = setup("/s/s1/?ver=foto.jpg", {
        "GET /shares/s1/entries": page([file("foto.jpg")]),
        "GET /shares/s1/preview": (init) => {
          const { Range } = init.headers as Record<string, string>;
          return { status: 206, raw: new Uint8Array(Range === "bytes=-2" ? end : signature) };
        },
      });
      const dialog = await viewer("foto.jpg");
      const img = within(dialog).getByRole("img", { name: "foto.jpg" });
      Object.defineProperty(img, "naturalWidth", { configurable: true, value: 400 });
      Object.defineProperty(img, "naturalHeight", { configurable: true, value: 300 });
      fireEvent.load(img);
      return { dialog, img, calls };
    }
    const JPEG = [0xff, 0xd8, 0xff];

    test("con una parte: se ve y se avisa", async () => {
      stubCanvas(half);
      const { dialog, img, calls } = await openPhoto(JPEG);
      expect(await within(dialog).findByText(/Esta foto está dañada/)).toBeInTheDocument();
      expect(img).toBeInTheDocument();
      expect(previewCalls(calls).map((call) => call.headers.Range)).toEqual(["bytes=-2", "bytes=0-2"]);
    });

    test("si acaba con la marca de fin está entera: no se examina", async () => {
      stubCanvas(half);
      const { dialog, calls } = await openPhoto(JPEG, [0xff, 0xd9]);
      await waitFor(() => expect(previewCalls(calls)).toHaveLength(1));
      await act(async () => {});
      expect(previewCalls(calls)).toHaveLength(1);
      expect(within(dialog).queryByText(/dañada/)).not.toBeInTheDocument();
    });

    test("sin nada que ver: el aviso ocupa su sitio, con la descarga", async () => {
      stubCanvas(nothing);
      const { dialog } = await openPhoto(JPEG);
      const alert = await within(dialog).findByRole("alert");
      expect(alert).toHaveTextContent("Esta foto está dañada");
      expect(within(alert).getByRole("button", { name: "Descargar" })).toBeInTheDocument();
      expect(within(dialog).queryByRole("img", { name: "foto.jpg" })).not.toBeInTheDocument();
    });

    test("un PNG transparente llamado .jpg no está dañado", async () => {
      stubCanvas(half);
      const { dialog, calls } = await openPhoto([0x89, 0x50, 0x4e]);
      await waitFor(() => expect(previewCalls(calls)).toHaveLength(2));
      await act(async () => {});
      expect(within(dialog).queryByText(/dañada/)).not.toBeInTheDocument();
    });

    test("si el navegador falsea el canvas, no se afirma nada", () => {
      stubCanvas(() => 200);
      const image = new Image();
      Object.defineProperty(image, "naturalWidth", { value: 4 });
      Object.defineProperty(image, "naturalHeight", { value: 4 });
      expect(jpegDamage(image)).toBe("none");
    });
  });

  test("si no se puede descargar, lo dice el visor y se olvida al cambiar de archivo", async () => {
    const downloads = captureDownloads();
    setup("/s/s1/?ver=b.png", { "HEAD /shares/s1/download": { status: 503 } });
    const dialog = await viewer("b.png");
    fireEvent.click(within(dialog).getByRole("button", { name: "Descargar" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("no está disponible");
    expect(downloads).toEqual([]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Archivo siguiente" }));
    await viewer("c.svg");
    await waitFor(() => expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument());
  });

  test("nombre inexistente o carpeta → «Este archivo no existe», sin botón Descargar", async () => {
    setup("/s/s1/?ver=nada.txt");
    const dialog = await viewer("nada.txt");
    const heading = await within(dialog).findByRole("heading", { name: "Este archivo no existe", level: 3 });
    // Como «Esta carpeta no existe» del explorador: icono en tono neutro, no rojo (ADR 0027 §71).
    const alert = within(dialog).getByRole("alert");
    expect(alert).toContainElement(heading);
    expect(alert).toHaveTextContent("Puede que se haya movido, renombrado o eliminado.");
    expect(alert.querySelector("[aria-hidden] svg")?.parentElement).toHaveClass("text-accent");
    expect(alert.innerHTML).not.toContain("text-danger");
    // Deshabilitado parecía activo (verde): en este estado no se muestra.
    expect(within(dialog).queryByRole("button", { name: "Descargar" })).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Cerrar visor" })).toBeVisible();
  });

  test("el nombre largo admite dos líneas en móvil y lleva title", async () => {
    const long = `${"Informe trimestral muy largo ".repeat(6)}.txt`;
    setup(`/s/s1/?ver=${encodeURIComponent(long)}`);
    const dialog = await viewer(long);
    const heading = within(dialog).getByRole("heading", { name: long });
    expect(heading).toHaveAttribute("title", long);
    expect(heading).toHaveClass("line-clamp-2", "sm:line-clamp-1", "wrap-anywhere");
    expect(heading).not.toHaveClass("truncate");
  });

  test("una carpeta en ?ver no se previsualiza", async () => {
    const { calls } = setup("/s/s1/?ver=Carpeta");
    expect(await within(await viewer("Carpeta")).findByText("Este archivo no existe")).toBeInTheDocument();
    expect(previewCalls(calls)).toEqual([]);
  });
});

describe("Visor › anterior y siguiente", () => {
  test("recorre solo archivos con ← →, indica la posición y Cerrar vuelve atrás", async () => {
    setup("/s/s1/");
    fireEvent.doubleClick(await row("a.txt"));
    const dialog = await viewer("a.txt");
    expect(within(dialog).getByText(/de 5/)).toHaveTextContent("Archivo 1 de 5");
    expect(within(dialog).getByRole("button", { name: "Archivo anterior" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );

    fireEvent.keyDown(dialog, { key: "ArrowRight" });
    await waitFor(() => expect(location()).toBe("/s/s1/?ver=b.png"));
    // La carpeta y el enlace roto se saltan.
    fireEvent.click(within(dialog).getByRole("button", { name: "Archivo siguiente" }));
    await waitFor(() => expect(location()).toBe("/s/s1/?ver=c.svg"));
    expect(dialog).toHaveAccessibleName("c.svg");
    expect(within(dialog).getByText(/de 5/)).toHaveTextContent("Archivo 3 de 5");
    fireEvent.keyDown(dialog, { key: "ArrowLeft" });
    await waitFor(() => expect(location()).toBe("/s/s1/?ver=b.png"));

    // Anterior/siguiente sustituyen la entrada: cerrar (Atrás) vuelve a la carpeta.
    fireEvent.click(within(dialog).getByRole("button", { name: "Cerrar visor" }));
    await waitFor(() => expect(location()).toBe("/s/s1/"));
  });

  test("en el último archivo «siguiente» queda deshabilitado", async () => {
    pdfMock.loadPdf.mockReturnValue({ promise: new Promise(() => {}), destroy: vi.fn() });
    setup("/s/s1/?ver=e.pdf");
    const dialog = await viewer("e.pdf");
    const next = within(dialog).getByRole("button", { name: "Archivo siguiente" });
    expect(next).toHaveAttribute("aria-disabled", "true");
    fireEvent.keyDown(dialog, { key: "ArrowRight" });
    expect(location()).toBe("/s/s1/?ver=e.pdf");
  });

  test("sigue el mismo orden que la tabla", async () => {
    const files = [file("a.txt"), file("b.png"), file("c.svg")];
    const { calls } = setup("/s/s1/", {
      "GET /shares/s1/entries": (_init, url) =>
        page(url.searchParams.get("order") === "desc" ? [...files].reverse() : files),
    });
    await row("a.txt");
    fireEvent.click(screen.getByRole("button", { name: "Nombre" }));
    await waitFor(() =>
      expect(calls.filter((call) => call.path.endsWith("/entries")).at(-1)?.params.order).toBe(
        "desc",
      ),
    );
    await waitFor(async () => {
      const grid = screen.getByRole("grid");
      expect(within(grid).getAllByRole("row")[1]).toHaveTextContent("c.svg");
    });
    fireEvent.doubleClick(await row("c.svg"));
    const dialog = await viewer("c.svg");
    fireEvent.keyDown(dialog, { key: "ArrowRight" });
    await waitFor(() => expect(location()).toBe("/s/s1/?ver=b.png"));
    fireEvent.keyDown(dialog, { key: "ArrowRight" });
    await waitFor(() => expect(location()).toBe("/s/s1/?ver=a.txt"));
  });

  test("con paginación pide la página siguiente al avanzar y al abrir por enlace", async () => {
    const entries = (_init: RequestInit, url: URL) =>
      url.searchParams.get("cursor") === "p2"
        ? page([file("x.txt"), file("y.txt")], null, 4)
        : page([file("a.txt"), file("b.png")], "p2", 4);
    const { calls } = setup("/s/s1/?ver=y.txt", { "GET /shares/s1/entries": entries });
    const dialog = await viewer("y.txt");
    await waitFor(() => expect(within(dialog).getByText(/de 4/)).toHaveTextContent("4 de 4"));
    expect(calls.some((call) => call.params.cursor === "p2")).toBe(true);
  });

  test("avanzar más allá de lo cargado carga la página siguiente", async () => {
    let releaseSecond: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      releaseSecond = resolve;
    });
    let asked = false;
    const fetchMock = mockApi({
      "GET /me": { body: userMe },
      "GET /shares": { body: SHARES },
    }).fetchMock;
    // La segunda página se retiene hasta que se pide avanzar.
    const base = fetchMock.getMockImplementation();
    fetchMock.mockImplementation(async (input, init) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname.endsWith("/entries")) {
        const cursor = url.searchParams.get("cursor");
        if (cursor === "p2") {
          asked = true;
          await gate;
        }
        const reply = cursor === "p2" ? page([dir("Z"), file("c.txt")], null, 4) : page([file("a.txt"), file("b.png")], "p2", 4);
        return new Response(JSON.stringify(reply.body), {
          headers: { "Content-Type": "application/json" },
        });
      }
      return base!(input, init);
    });
    renderApp("/s/s1/?ver=b.png");
    const dialog = await viewer("b.png");
    await waitFor(() => expect(asked).toBe(true));
    expect(within(dialog).getByText(/de 2/)).toHaveTextContent("2 de 2+");
    fireEvent.keyDown(dialog, { key: "ArrowRight" });
    await act(async () => releaseSecond());
    await waitFor(() => expect(location()).toBe("/s/s1/?ver=c.txt"));
  });
});

describe("Visor › navegación pendiente", () => {
  /** Dos páginas; la segunda se retiene hasta llamar a `release`. */
  function heldSecondPage() {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const state = { asked: false };
    const fetchMock = mockApi({
      "GET /me": { body: userMe },
      "GET /shares": { body: SHARES },
    }).fetchMock;
    const base = fetchMock.getMockImplementation();
    fetchMock.mockImplementation(async (input, init) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname.endsWith("/entries")) {
        const cursor = url.searchParams.get("cursor");
        if (cursor === "p2") {
          state.asked = true;
          await gate;
        }
        const reply =
          cursor === "p2"
            ? page([file("c.txt")], null, 3)
            : page([file("a.txt"), file("b.png")], "p2", 3);
        return new Response(JSON.stringify(reply.body), {
          headers: { "Content-Type": "application/json" },
        });
      }
      return base!(input, init);
    });
    return { state, release: () => release() };
  }

  test("cerrar el visor mientras carga la página siguiente no lo reabre", async () => {
    const held = heldSecondPage();
    renderApp("/s/s1/?ver=b.png");
    const dialog = await viewer("b.png");
    await waitFor(() => expect(held.state.asked).toBe(true));
    fireEvent.keyDown(dialog, { key: "ArrowRight" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cerrar visor" }));
    await waitFor(() => expect(location()).toBe("/s/s1/"));
    await act(async () => held.release());
    await row("c.txt");
    expect(location()).toBe("/s/s1/");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("cambiar de archivo mientras carga la página siguiente cancela el avance", async () => {
    const held = heldSecondPage();
    renderApp("/s/s1/?ver=b.png");
    const dialog = await viewer("b.png");
    await waitFor(() => expect(held.state.asked).toBe(true));
    fireEvent.keyDown(dialog, { key: "ArrowRight" });
    fireEvent.keyDown(dialog, { key: "ArrowLeft" });
    await waitFor(() => expect(location()).toBe("/s/s1/?ver=a.txt"));
    await act(async () => held.release());
    await waitFor(() => expect(within(dialog).getByText(/de 3/)).toHaveTextContent("1 de 3"));
    expect(location()).toBe("/s/s1/?ver=a.txt");
  });
});

describe("Visor › ← → en contenido desplazable", () => {
  /** Simula un desplazable horizontal de 1000 px visibles sobre `scrollWidth`. */
  function scrollable(element: HTMLElement, scrollWidth: number, scrollLeft = 0) {
    element.style.overflowX = "auto";
    Object.defineProperty(element, "scrollWidth", { configurable: true, value: scrollWidth });
    Object.defineProperty(element, "scrollLeft", {
      configurable: true,
      writable: true,
      value: scrollLeft,
    });
  }

  test("canScrollHorizontally según overflow y posición", () => {
    const element = document.createElement("div");
    document.body.append(element);
    scrollable(element, 1000);
    expect(canScrollHorizontally(element, 1)).toBe(false);
    scrollable(element, 1500, 0);
    expect(canScrollHorizontally(element, 1)).toBe(true);
    expect(canScrollHorizontally(element, -1)).toBe(false);
    scrollable(element, 1500, 500);
    expect(canScrollHorizontally(element, 1)).toBe(false);
    expect(canScrollHorizontally(element, -1)).toBe(true);
    element.style.overflowX = "hidden";
    expect(canScrollHorizontally(element, -1)).toBe(false);
    element.remove();
  });

  test("en el texto sin ajustar, ← → desplazan hasta el borde y luego cambian de archivo", async () => {
    setup("/s/s1/?ver=b.png", {
      "GET /shares/s1/preview": {
        raw: new TextEncoder().encode("línea muy larga"),
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      },
    });
    const dialog = await viewer("b.png");
    fireEvent.keyDown(dialog, { key: "ArrowLeft" });
    await waitFor(() => expect(location()).toBe("/s/s1/?ver=a.txt"));
    const pre = await within(dialog).findByLabelText("Contenido del archivo");

    // Al principio de una línea larga: → desplaza (sin preventDefault) y ← no tiene recorrido.
    scrollable(pre, 3000, 0);
    expect(fireEvent.keyDown(pre, { key: "ArrowRight" })).toBe(true);
    expect(location()).toBe("/s/s1/?ver=a.txt");

    // En medio: ← también desplaza.
    scrollable(pre, 3000, 800);
    expect(fireEvent.keyDown(pre, { key: "ArrowLeft" })).toBe(true);
    expect(location()).toBe("/s/s1/?ver=a.txt");

    // En el borde derecho: → cambia de archivo.
    scrollable(pre, 3000, 2000);
    expect(fireEvent.keyDown(pre, { key: "ArrowRight" })).toBe(false);
    await waitFor(() => expect(location()).toBe("/s/s1/?ver=b.png"));
  });

  test("el PDF ampliado es enfocable y → lo desplaza", async () => {
    const renderPage = vi.fn(() => ({ promise: Promise.resolve(2), cancel: vi.fn() }));
    pdfMock.loadPdf.mockReturnValue({
      promise: Promise.resolve({
        numPages: 1,
        renderPage,
        pageSize: () => Promise.resolve({ width: 600, height: 800 }),
        releasePage: vi.fn(),
      }),
      destroy: vi.fn(),
    });
    setup("/s/s1/?ver=d.zip", {
      "GET /shares/s1/entries": page([file("d.zip"), file("e.pdf"), file("f.txt")]),
    });
    const dialog = await viewer("d.zip");
    fireEvent.keyDown(dialog, { key: "ArrowRight" });
    await waitFor(() => expect(location()).toBe("/s/s1/?ver=e.pdf"));
    const region = await within(dialog).findByRole("region", { name: "Páginas del PDF" });
    expect(region).toHaveAttribute("tabindex", "0");
    scrollable(region, 2500, 0);
    expect(fireEvent.keyDown(region, { key: "ArrowRight" })).toBe(true);
    expect(location()).toBe("/s/s1/?ver=e.pdf");
    // Sin recorrido a la izquierda: ← cambia de archivo.
    expect(fireEvent.keyDown(region, { key: "ArrowLeft" })).toBe(false);
    await waitFor(() => expect(location()).toBe("/s/s1/?ver=d.zip"));
  });
});

describe("Visor › texto", () => {
  test("muestra el texto en <pre>, sustituye bytes inválidos y ajusta líneas", async () => {
    const bytes = new Uint8Array([0x68, 0x6f, 0x6c, 0x61, 0xff, 0x0a, 0xc3, 0xb1, 0xc3, 0xb1]);
    const { calls } = setup("/s/s1/?ver=a.txt", {
      "GET /shares/s1/preview": {
        raw: bytes,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      },
    });
    const dialog = await viewer("a.txt");
    const pre = await within(dialog).findByLabelText("Contenido del archivo");
    expect(pre.tagName).toBe("PRE");
    expect(pre.textContent).toBe("hola�\nññ");
    expect(previewCalls(calls)[0]?.params).toEqual({ path: "a.txt" });

    // Interruptor (no un botón que solo cambia de color): role="switch" y aria-checked.
    const wrap = within(dialog).getByRole("switch", { name: "Ajustar líneas" });
    expect(wrap).toHaveAttribute("aria-checked", "true");
    expect(pre).toHaveClass("whitespace-pre-wrap");
    // Con líneas ajustadas, columna limitada a 56,25rem; sin ajustar, todo el ancho (ADR 0027 §69).
    expect(pre.className).toContain("56.25rem");
    fireEvent.click(wrap);
    expect(wrap).toHaveAttribute("aria-checked", "false");
    expect(pre).toHaveClass("whitespace-pre");
    expect(pre.className).not.toContain("56.25rem");
    fireEvent.click(wrap);
    expect(wrap).toHaveAttribute("aria-checked", "true");
  });

  test("un archivo vacío lo dice, sin una zona en blanco", async () => {
    setup("/s/s1/?ver=a.txt", { "GET /shares/s1/preview": { raw: new Uint8Array() } });
    const dialog = await viewer("a.txt");
    expect(await within(dialog).findByText("El archivo está vacío")).toBeVisible();
    expect(within(dialog).queryByLabelText("Contenido del archivo")).toBeNull();
    expect(within(dialog).queryByRole("switch", { name: "Ajustar líneas" })).toBeNull();
  });

  test("413: demasiado grande, con descarga", async () => {
    const downloads = captureDownloads();
    setup("/s/s1/?ver=a.txt", {
      "GET /shares/s1/preview": apiError(413, "PAYLOAD_TOO_LARGE", "El texto supera 1 MiB."),
    });
    const dialog = await viewer("a.txt");
    const status = await within(dialog).findByText(
      "Demasiado grande para previsualizar (más de 1 MB)",
    );
    fireEvent.click(within(status.parentElement!).getByRole("button", { name: "Descargar" }));
    await waitFor(() => expect(downloads).toEqual(["/api/v1/shares/s1/download?path=a.txt"]));
  });

  test("415: no se puede previsualizar, con descarga", async () => {
    setup("/s/s1/?ver=a.txt", {
      "GET /shares/s1/preview": apiError(415, "UNSUPPORTED_FILE_TYPE", "Tipo no admitido."),
    });
    const dialog = await viewer("a.txt");
    const title = await within(dialog).findByText("No se puede previsualizar");
    expect(within(title.parentElement!).getByRole("button", { name: "Descargar" })).toBeVisible();
  });

  test("tipo no admitido: sin petición, mensaje y descarga (también en la cabecera)", async () => {
    const downloads = captureDownloads();
    const { calls } = setup("/s/s1/?ver=d.zip");
    const dialog = await viewer("d.zip");
    expect(within(dialog).getByText("No se puede previsualizar")).toBeInTheDocument();
    expect(previewCalls(calls)).toEqual([]);
    const header = within(dialog).getAllByRole("button", { name: "Descargar" })[0]!;
    fireEvent.click(header);
    await waitFor(() => expect(downloads).toEqual(["/api/v1/shares/s1/download?path=d.zip"]));
  });
});

describe("Visor › PDF", () => {
  // jsdom no maqueta: contenedor de 1000 × 800 px (beforeAll). Páginas de 600 × 800
  // ajustadas a 900 px (precisión 32) → 1,5 × = 900 × 1200 px; margen 16 y hueco 12.
  const TOP = (page: number) => 16 + (page - 1) * 1212;

  function fakeDocument(numPages: number, sizes: Record<number, Promise<{ width: number; height: number }>> = {}) {
    const cancel = vi.fn();
    const renderPage = vi.fn((_n: number, _c: HTMLCanvasElement, request: ScaleRequest) => ({
      promise: Promise.resolve("scale" in request ? request.scale : 1),
      cancel,
    }));
    const pageSize = vi.fn((n: number) => sizes[n] ?? Promise.resolve({ width: 600, height: 800 }));
    const releasePage = vi.fn();
    const doc: PdfDocument = { numPages, renderPage, pageSize, releasePage };
    return { doc, renderPage, cancel, pageSize, releasePage };
  }

  async function openPdf(numPages: number, sizes?: Parameters<typeof fakeDocument>[1]) {
    const fake = fakeDocument(numPages, sizes);
    const destroy = vi.fn();
    pdfMock.loadPdf.mockReturnValue({ promise: Promise.resolve(fake.doc), destroy });
    setup("/s/s1/?ver=e.pdf");
    const dialog = await viewer("e.pdf");
    const region = await within(dialog).findByRole("region", { name: "Páginas del PDF" });
    return { dialog, region, destroy, ...fake };
  }

  /** Páginas con canvas (las que se pintan). */
  function painted(region: HTMLElement) {
    return Array.from(region.querySelectorAll("canvas")).map((canvas) =>
      Number(canvas.closest("[data-page]")?.getAttribute("data-page")),
    );
  }

  function scrollTo(region: HTMLElement, top: number) {
    region.scrollTop = top;
    fireEvent.scroll(region);
  }

  test("páginas continuas: todas con su hueco, solo las cercanas con canvas, zoom", async () => {
    const { dialog, region, renderPage, destroy } = await openPdf(12);
    expect(pdfMock.loadPdf).toHaveBeenCalledWith("/api/v1/shares/s1/preview?path=e.pdf");
    // Las 12 páginas reservan su tamaño, con nombre accesible.
    const pages = within(region).getAllByRole("img");
    expect(pages).toHaveLength(12);
    expect(pages[11]).toHaveAccessibleName("Página 12 de 12");
    expect(pages[0]).toHaveStyle({ width: "900px", height: "1200px" });
    // Visible la 1 y se prepara la siguiente: dos canvas, no doce.
    await waitFor(() => expect(painted(region)).toEqual([1, 2]));
    await waitFor(() => expect(renderPage.mock.calls.at(-1)?.[2]).toEqual({ scale: 1.5 }));
    expect(new Set(renderPage.mock.calls.map(([n]) => n))).toEqual(new Set([1, 2]));
    // «Ajustar al ancho» es el 100 % (§66).
    const percent = within(dialog).getByRole("textbox", { name: "Zoom (%)" });
    expect(percent).toHaveValue("100");

    // Los botones suman o restan 10 puntos.
    fireEvent.click(within(dialog).getByRole("button", { name: "Ampliar" }));
    await waitFor(() => expect(renderPage.mock.calls.at(-1)?.[2]).toEqual({ scale: expect.closeTo(1.65) }));
    expect(percent).toHaveValue("110");
    expect(pages[0]).toHaveStyle({ width: "990px", height: "1320px" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reducir" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Reducir" }));
    await waitFor(() => expect(percent).toHaveValue("90"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Ajustar al ancho" }));
    await waitFor(() => expect(renderPage.mock.calls.at(-1)?.[2]).toEqual({ scale: 1.5 }));
    expect(percent).toHaveValue("100");

    // El porcentaje se escribe (Intro), acotado a 25–400 %; lo que no es un número se descarta.
    fireEvent.change(percent, { target: { value: "150 %" } });
    fireEvent.keyDown(percent, { key: "Enter" });
    await waitFor(() => expect(pages[0]).toHaveStyle({ width: "1350px" }));
    expect(percent).toHaveValue("150");
    fireEvent.change(percent, { target: { value: "9000" } });
    fireEvent.blur(percent);
    await waitFor(() => expect(percent).toHaveValue("400"));
    expect(within(dialog).getByRole("button", { name: "Ampliar" })).toBeDisabled();
    fireEvent.change(percent, { target: { value: "abc" } });
    fireEvent.blur(percent);
    expect(percent).toHaveValue("400");
    fireEvent.click(within(dialog).getByRole("button", { name: "Ajustar al ancho" }));
    await waitFor(() => expect(percent).toHaveValue("100"));

    // Cambiar de archivo destruye el documento.
    fireEvent.keyDown(dialog, { key: "ArrowLeft" });
    await waitFor(() => expect(location()).toBe("/s/s1/?ver=d.zip"));
    expect(destroy).toHaveBeenCalled();
  });

  test("el campo sigue al desplazamiento y las páginas lejanas se liberan", async () => {
    const { dialog, region, cancel, releasePage } = await openPdf(12);
    const field = within(dialog).getByRole("textbox", { name: "Página" });
    await waitFor(() => expect(painted(region)).toEqual([1, 2]));
    const first = region.querySelector<HTMLCanvasElement>('[data-page="1"] canvas')!;
    first.width = 300;
    first.height = 400;

    // En mitad de la página 6: se pintan la 5, la 6 y la 7.
    scrollTo(region, TOP(6) + 100);
    await waitFor(() => expect(field).toHaveValue("6"));
    await waitFor(() => expect(painted(region)).toEqual([5, 6, 7]));
    // La 1 sale: render cancelado, canvas vaciado y página liberada en pdf.js.
    expect(first.width).toBe(0);
    expect(first.height).toBe(0);
    expect(cancel).toHaveBeenCalled();
    expect(releasePage).toHaveBeenCalledWith(1);
    expect(releasePage).toHaveBeenCalledWith(2);

    // Con dos páginas a la vista, la que ocupa más (la 4: 648 px frente a 140).
    scrollTo(region, TOP(3) + 1060);
    await waitFor(() => expect(field).toHaveValue("4"));
    expect(painted(region)).toEqual([2, 3, 4, 5]);

    // Al final, la última. Desplazarse no se anuncia (solo los saltos pedidos).
    scrollTo(region, 16 * 2 + 12 * 1200 + 11 * 12 - 800);
    await waitFor(() => expect(field).toHaveValue("12"));
    expect(within(dialog).getByRole("button", { name: "Página siguiente" })).toBeDisabled();
    expect(within(dialog).queryByText(/^Página \d+ de 12$/)).toBeNull();
  });

  test("ir a página: Intro y salir del campo desplazan; fuera de 1..N vuelve a la actual", async () => {
    const { dialog, region, renderPage } = await openPdf(12);
    const field = within(dialog).getByRole("textbox", { name: "Página" });
    expect(field).toHaveValue("1");
    expect(field).toHaveAttribute("inputmode", "numeric");
    expect(field).toHaveAccessibleDescription("de 12");

    // Intro salta (la página arriba, con el hueco entre páginas encima) y el foco sigue en el campo.
    field.focus();
    fireEvent.change(field, { target: { value: "7" } });
    expect(region.scrollTop).toBe(0);
    fireEvent.keyDown(field, { key: "Enter" });
    expect(region.scrollTop).toBe(TOP(7) - 12);
    expect(field).toHaveValue("7");
    expect(field).toHaveFocus();
    expect(within(dialog).getByText("Página 7 de 12")).toBeInTheDocument();
    await waitFor(() => expect(painted(region)).toEqual([6, 7, 8]));
    expect(renderPage.mock.calls.map(([n]) => n)).toContain(7);

    // Salir del campo también salta.
    fireEvent.change(field, { target: { value: " 12 " } });
    fireEvent.blur(field);
    expect(region.scrollTop).toBe(TOP(12) - 12);
    expect(field).toHaveValue("12");
    expect(within(dialog).getByRole("button", { name: "Página siguiente" })).toBeDisabled();

    // Valores no válidos: vuelve en silencio a la página actual, sin errores ni desplazamiento.
    for (const value of ["0", "13", "abc", "", "-2", "3.5", "1e1"]) {
      fireEvent.change(field, { target: { value } });
      fireEvent.keyDown(field, { key: "Enter" });
      expect(field).toHaveValue("12");
    }
    fireEvent.change(field, { target: { value: "99" } });
    fireEvent.blur(field);
    expect(field).toHaveValue("12");
    expect(region.scrollTop).toBe(TOP(12) - 12);
    expect(within(dialog).queryByRole("alert")).toBeNull();
    expect(field).not.toHaveAttribute("aria-invalid");

    // Las flechas de página desplazan a la anterior/siguiente y actualizan el campo.
    fireEvent.click(within(dialog).getByRole("button", { name: "Página anterior" }));
    expect(field).toHaveValue("11");
    expect(region.scrollTop).toBe(TOP(11) - 12);
    expect(within(dialog).getByText("Página 11 de 12")).toBeInTheDocument();
  });

  test("el tamaño real de cada página corrige su hueco sin mover el punto de lectura", async () => {
    let resolve!: (size: { width: number; height: number }) => void;
    const landscape = new Promise<{ width: number; height: number }>((done) => (resolve = done));
    const { dialog, region } = await openPdf(12, { 3: landscape });
    const field = within(dialog).getByRole("textbox", { name: "Página" });
    fireEvent.change(field, { target: { value: "6" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(region.scrollTop).toBe(TOP(6) - 12);

    // La página 3 resulta apaisada (600 × 400 → 900 × 600): todo lo de debajo sube 600 px.
    await act(async () => resolve({ width: 600, height: 400 }));
    await waitFor(() =>
      expect(region.querySelector('[data-page="3"]')).toHaveStyle({ height: "600px" }),
    );
    expect(region.scrollTop).toBe(TOP(6) - 12 - 600);
    expect(field).toHaveValue("6");
  });

  test("PDF cifrado: mensaje y descarga", async () => {
    const downloads = captureDownloads();
    pdfMock.loadPdf.mockImplementation(() => ({
      promise: Promise.reject(Object.assign(new Error("pw"), { name: "PasswordException" })),
      destroy: vi.fn(),
    }));
    setup("/s/s1/?ver=e.pdf");
    const dialog = await viewer("e.pdf");
    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent("protegido con contraseña");
    fireEvent.click(within(alert).getByRole("button", { name: "Descargar" }));
    await waitFor(() => expect(downloads).toEqual(["/api/v1/shares/s1/download?path=e.pdf"]));
  });

  test("un error al pintar una página muestra el error con descarga", async () => {
    const fake = fakeDocument(3);
    fake.renderPage.mockImplementation(() => ({
      promise: Promise.reject(Object.assign(new Error("x"), { name: "FormatError" })),
      cancel: vi.fn(),
    }));
    pdfMock.loadPdf.mockReturnValue({ promise: Promise.resolve(fake.doc), destroy: vi.fn() });
    setup("/s/s1/?ver=e.pdf");
    const dialog = await viewer("e.pdf");
    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent("dañado");
    expect(within(alert).getByRole("button", { name: "Descargar" })).toBeInTheDocument();
  });

  test("escribir en el campo de página no dispara los atajos del visor", async () => {
    const { dialog } = await openPdf(5);
    const field = within(dialog).getByRole("textbox", { name: "Página" });
    field.focus();
    // ← → mueven el cursor dentro del campo: no cambian de archivo (e.pdf no es
    // el primero, así que ← sí cambiaría fuera del campo).
    expect(fireEvent.keyDown(field, { key: "ArrowLeft" })).toBe(true);
    expect(fireEvent.keyDown(field, { key: "ArrowRight" })).toBe(true);
    for (const key of ["2", "Backspace", "Home", "End"]) fireEvent.keyDown(field, { key });
    expect(location()).toBe("/s/s1/?ver=e.pdf");
    expect(dialog).toBeVisible();
    // Fuera del campo, ← sigue cambiando de archivo; ↑ ↓, Av/Re Pág, Inicio y
    // Fin en las páginas son del navegador (no se interceptan).
    const region = within(dialog).getByRole("region", { name: "Páginas del PDF" });
    for (const key of ["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"]) {
      expect(fireEvent.keyDown(region, { key })).toBe(true);
    }
    expect(location()).toBe("/s/s1/?ver=e.pdf");
    fireEvent.keyDown(dialog, { key: "ArrowLeft" });
    await waitFor(() => expect(location()).toBe("/s/s1/?ver=d.zip"));
  });

  test("con una sola página no hay navegación de páginas ni campo", async () => {
    const { dialog } = await openPdf(1);
    const toolbar = within(dialog).getByRole("toolbar", { name: "Controles del PDF" });
    expect(within(toolbar).queryByRole("textbox", { name: "Página" })).toBeNull();
    expect(within(toolbar).queryByRole("button", { name: /^Página/ })).toBeNull();
    expect(within(toolbar).queryByText(/de 1/)).toBeNull();
    // El zoom sigue y la página conserva su nombre accesible.
    expect(within(toolbar).getByRole("button", { name: "Ajustar al ancho" })).toBeInTheDocument();
    expect(within(dialog).getByRole("img", { name: "Página 1 de 1" })).toBeInTheDocument();
  });

  test("flechas de página distintas de las de archivo y botones de 44 px en móvil", async () => {
    const { dialog } = await openPdf(3);
    const icon = (name: string) =>
      within(dialog).getByRole("button", { name }).querySelector("svg")?.getAttribute("class");
    expect(icon("Página anterior")).toContain("lucide-chevron-up");
    expect(icon("Página siguiente")).toContain("lucide-chevron-down");
    expect(icon("Archivo anterior")).toContain("lucide-chevron-left");
    expect(icon("Archivo siguiente")).toContain("lucide-chevron-right");
    const toolbar = within(dialog).getByRole("toolbar", { name: "Controles del PDF" });
    for (const button of within(toolbar).getAllByRole("button")) {
      expect(button).toHaveClass("size-11", "sm:size-10");
    }
    expect(within(toolbar).getByRole("textbox", { name: "Página" })).toHaveClass("h-11", "w-11");
    expect(within(toolbar).getByRole("textbox", { name: "Zoom (%)" })).toHaveClass("h-11", "w-11");
  });

  test("Ctrl + rueda y doble clic amplían solo el documento; se pinta al terminar el gesto", async () => {
    const { dialog, region, renderPage } = await openPdf(3);
    const percent = within(dialog).getByRole("textbox", { name: "Zoom (%)" });
    const pages = within(region).getAllByRole("img");
    await waitFor(() => expect(renderPage.mock.calls.at(-1)?.[2]).toEqual({ scale: 1.5 }));
    const rendered = renderPage.mock.calls.length;

    vi.useFakeTimers();
    try {
      // Rueda sin Ctrl: desplazamiento normal (no se cancela).
      expect(fireEvent.wheel(region, { deltaY: -100 })).toBe(true);
      // Ctrl + rueda: cancelada (sin zoom de la página) y ×1,25 por clic de rueda.
      expect(fireEvent.wheel(region, { deltaY: -100, ctrlKey: true })).toBe(false);
      expect(percent).toHaveValue("125");
      expect(pages[0]).toHaveStyle({ width: "1125px" });
      // Mientras dura el gesto, los canvas no se vuelven a pintar.
      expect(renderPage.mock.calls.length).toBe(rendered);
      await act(async () => {
        vi.advanceTimersByTime(200);
      });
    } finally {
      vi.useRealTimers();
    }
    await waitFor(() => expect(renderPage.mock.calls.at(-1)?.[2]).toEqual({ scale: 1.875 }));

    // Doble clic: a 100 % y, desde ahí, a 200 %.
    fireEvent.doubleClick(region, { clientX: 10, clientY: 10 });
    await waitFor(() => expect(percent).toHaveValue("100"));
    fireEvent.doubleClick(region, { clientX: 10, clientY: 10 });
    await waitFor(() => expect(percent).toHaveValue("200"));
  });

  test("pellizco con dos dedos: amplía y cancela el zoom de la página", async () => {
    const { dialog, region } = await openPdf(2);
    const percent = within(dialog).getByRole("textbox", { name: "Zoom (%)" });
    const touches = (gap: number) => [
      { identifier: 1, clientX: 100, clientY: 100 },
      { identifier: 2, clientX: 100 + gap, clientY: 100 },
    ];
    fireEvent.touchStart(region, { touches: touches(100) });
    expect(fireEvent.touchMove(region, { touches: touches(150) })).toBe(false);
    expect(percent).toHaveValue("150");
    fireEvent.touchEnd(region, { touches: [] });
    // Un solo dedo desplaza: no se cancela.
    fireEvent.touchStart(region, { touches: touches(0).slice(0, 1) });
    expect(fireEvent.touchMove(region, { touches: touches(0).slice(0, 1) })).toBe(true);
  });
});

describe("Visor › zoom de la imagen", () => {
  // Contenedor de 1000 × 800 (beforeAll) sin margen en jsdom; foto de 4000 × 2000.
  async function openImage(width = 4000, height = 2000) {
    setup("/s/s1/?ver=b.png");
    const dialog = await viewer("b.png");
    const img = within(dialog).getByRole("img", { name: "b.png" });
    Object.defineProperty(img, "naturalWidth", { configurable: true, value: width });
    Object.defineProperty(img, "naturalHeight", { configurable: true, value: height });
    fireEvent.load(img);
    const percent = within(dialog).getByRole("textbox", { name: "Zoom (%)" });
    return { dialog, img, percent, region: within(dialog).getByRole("region", { name: "Imagen" }) };
  }

  test("ajustada a la ventana; botones ×1,25, porcentaje escrito y doble clic al 100 %", async () => {
    const { dialog, img, percent, region } = await openImage();
    // 1000 / 4000 = 25 %.
    await waitFor(() => expect(percent).toHaveValue("25"));
    expect(img).toHaveStyle({ width: "1000px", height: "500px" });
    expect(within(dialog).getByRole("button", { name: "Reducir" })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "Ajustar a la ventana" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    fireEvent.click(within(dialog).getByRole("button", { name: "Ampliar" }));
    await waitFor(() => expect(img).toHaveStyle({ width: "1250px" }));
    expect(percent).toHaveValue("31");

    fireEvent.change(percent, { target: { value: "100" } });
    fireEvent.keyDown(percent, { key: "Enter" });
    await waitFor(() => expect(img).toHaveStyle({ width: "4000px", height: "2000px" }));
    // Tope: 800 %.
    fireEvent.change(percent, { target: { value: "5000" } });
    fireEvent.blur(percent);
    await waitFor(() => expect(percent).toHaveValue("800"));

    fireEvent.doubleClick(region, { clientX: 500, clientY: 400 });
    await waitFor(() => expect(percent).toHaveValue("25"));
    fireEvent.doubleClick(region, { clientX: 500, clientY: 400 });
    await waitFor(() => expect(percent).toHaveValue("100"));
  });

  test("Ctrl + rueda amplía solo la imagen y no baja del ajuste", async () => {
    const { percent, region } = await openImage();
    await waitFor(() => expect(percent).toHaveValue("25"));
    expect(fireEvent.wheel(region, { deltaY: -100, ctrlKey: true })).toBe(false);
    await waitFor(() => expect(percent).toHaveValue("31"));
    fireEvent.wheel(region, { deltaY: 300, ctrlKey: true });
    fireEvent.wheel(region, { deltaY: 300, ctrlKey: true });
    await waitFor(() => expect(percent).toHaveValue("25"));
  });

  test("una imagen más pequeña que la ventana se ve a tamaño real; doble clic la dobla", async () => {
    const { img, percent, region } = await openImage(200, 100);
    await waitFor(() => expect(percent).toHaveValue("100"));
    expect(img).toHaveStyle({ width: "200px", height: "100px" });
    fireEvent.doubleClick(region, { clientX: 500, clientY: 400 });
    await waitFor(() => expect(img).toHaveStyle({ width: "400px" }));
  });

  test("sin tamaño propio (SVG sin dimensiones): sin zoom", async () => {
    setup("/s/s1/?ver=c.svg");
    const dialog = await viewer("c.svg");
    fireEvent.load(within(dialog).getByRole("img", { name: "c.svg" }));
    expect(within(dialog).getByRole("button", { name: "Ampliar" })).toBeDisabled();
    expect(within(dialog).getByRole("textbox", { name: "Zoom (%)" })).toBeDisabled();
  });
});
