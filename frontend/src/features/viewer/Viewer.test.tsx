import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { Entry } from "@/types/api";
import { apiError, mockApi, renderApp, userMe, type MockReply } from "../../../tests/utils";
import { pdfErrorMessage } from "./pdfErrors";
import type { PdfDocument, PdfLoad, ScaleRequest } from "./pdfjs";
import { canScrollHorizontally } from "./scroll";
import { decodeText } from "./TextView";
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
  shares: [{ id: "s1", name: "peliculas", access: "view", read_only: false, free_bytes: null }],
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
  return { body: { path: "", entries, next_cursor: next, total } };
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

async function row(name: string) {
  const grid = await screen.findByRole("grid");
  const found = (await within(grid).findAllByRole("row")).find((item) =>
    within(item).queryByText(name, { exact: true }),
  );
  if (!found) throw new Error(`Sin fila ${name}`);
  return found;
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

  test("el texto UTF-8 inválido se decodifica con sustitución", () => {
    const bytes = new Uint8Array([0x68, 0x6f, 0x6c, 0x61, 0xff, 0xfe, 0x21, 0xc3, 0xb1]);
    expect(decodeText(bytes.buffer)).toBe("hola��!ñ");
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
    expect(downloads).toEqual(["/api/v1/shares/s1/download?path=b.png"]);
  });

  test("nombre inexistente o carpeta → «No encontrado», sin botón Descargar", async () => {
    setup("/s/s1/?ver=nada.txt");
    const dialog = await viewer("nada.txt");
    expect(await within(dialog).findByText("No encontrado")).toBeInTheDocument();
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
    expect(await within(await viewer("Carpeta")).findByText("No encontrado")).toBeInTheDocument();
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
      promise: Promise.resolve({ numPages: 1, renderPage }),
      destroy: vi.fn(),
    });
    setup("/s/s1/?ver=d.zip", {
      "GET /shares/s1/entries": page([file("d.zip"), file("e.pdf"), file("f.txt")]),
    });
    const dialog = await viewer("d.zip");
    fireEvent.keyDown(dialog, { key: "ArrowRight" });
    await waitFor(() => expect(location()).toBe("/s/s1/?ver=e.pdf"));
    const region = await within(dialog).findByRole("region", { name: "Página del PDF" });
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
    const bytes = new Uint8Array([0x68, 0x6f, 0x6c, 0x61, 0xff, 0x0a, 0xc3, 0xb1]);
    const { calls } = setup("/s/s1/?ver=a.txt", {
      "GET /shares/s1/preview": {
        raw: bytes,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      },
    });
    const dialog = await viewer("a.txt");
    const pre = await within(dialog).findByLabelText("Contenido del archivo");
    expect(pre.tagName).toBe("PRE");
    expect(pre.textContent).toBe("hola�\nñ");
    expect(previewCalls(calls)[0]?.params).toEqual({ path: "a.txt" });

    // Interruptor (no un botón que solo cambia de color): role="switch" y aria-checked.
    const wrap = within(dialog).getByRole("switch", { name: "Ajustar líneas" });
    expect(wrap).toHaveAttribute("aria-checked", "true");
    expect(pre).toHaveClass("whitespace-pre-wrap");
    fireEvent.click(wrap);
    expect(wrap).toHaveAttribute("aria-checked", "false");
    expect(pre).toHaveClass("whitespace-pre");
    fireEvent.click(wrap);
    expect(wrap).toHaveAttribute("aria-checked", "true");
  });

  test("413: demasiado grande, con descarga", async () => {
    const downloads = captureDownloads();
    setup("/s/s1/?ver=a.txt", {
      "GET /shares/s1/preview": apiError(413, "PAYLOAD_TOO_LARGE", "El texto supera 1 MiB."),
    });
    const dialog = await viewer("a.txt");
    const status = await within(dialog).findByText(
      "Demasiado grande para previsualizar (más de 1 MiB)",
    );
    fireEvent.click(within(status.parentElement!).getByRole("button", { name: "Descargar" }));
    expect(downloads).toEqual(["/api/v1/shares/s1/download?path=a.txt"]);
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
    expect(downloads).toEqual(["/api/v1/shares/s1/download?path=d.zip"]);
  });
});

describe("Visor › PDF", () => {
  function fakeDocument(numPages: number) {
    const cancel = vi.fn();
    const renderPage = vi.fn((_n: number, _c: HTMLCanvasElement, request: ScaleRequest) => ({
      promise: Promise.resolve("scale" in request ? request.scale : 1),
      cancel,
    }));
    const doc: PdfDocument = { numPages, renderPage };
    return { doc, renderPage, cancel };
  }

  test("carga pdf.js bajo demanda, pinta en canvas, cambia de página y de zoom", async () => {
    const { doc, renderPage, cancel } = fakeDocument(3);
    const destroy = vi.fn();
    pdfMock.loadPdf.mockReturnValue({ promise: Promise.resolve(doc), destroy });
    setup("/s/s1/?ver=e.pdf");
    const dialog = await viewer("e.pdf");
    expect(await within(dialog).findByText("Página 1 de 3")).toBeInTheDocument();
    expect(pdfMock.loadPdf).toHaveBeenCalledWith("/api/v1/shares/s1/preview?path=e.pdf");
    // El primer render puede salir antes de medir el ancho: se espera al definitivo
    // (1000 px de contenedor − 32 de margen = 968, limitado a 900: precisión 32).
    await waitFor(() => expect(renderPage.mock.calls.at(-1)?.[2]).toEqual({ fitWidth: 900 }));
    const [number, canvas, request] = renderPage.mock.calls.at(-1)!;
    expect(number).toBe(1);
    expect(canvas.tagName).toBe("CANVAS");
    expect(request).toEqual({ fitWidth: 900 });

    fireEvent.click(within(dialog).getByRole("button", { name: "Página siguiente" }));
    expect(within(dialog).getByText("Página 2 de 3")).toBeInTheDocument();
    await waitFor(() => expect(renderPage.mock.calls.at(-1)?.[0]).toBe(2));
    expect(cancel).toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Ampliar" }));
    await waitFor(() => expect(renderPage.mock.calls.at(-1)?.[2]).toEqual({ scale: 1.25 }));
    expect(await within(dialog).findByText("125 %")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Ajustar al ancho" }));
    await waitFor(() => expect(renderPage.mock.calls.at(-1)?.[2]).toEqual({ fitWidth: 900 }));

    // Cambiar de archivo destruye el documento.
    fireEvent.keyDown(dialog, { key: "ArrowLeft" });
    await waitFor(() => expect(location()).toBe("/s/s1/?ver=d.zip"));
    expect(destroy).toHaveBeenCalled();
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
    expect(downloads).toEqual(["/api/v1/shares/s1/download?path=e.pdf"]);
  });

  async function openPdf(numPages: number) {
    const fake = fakeDocument(numPages);
    pdfMock.loadPdf.mockReturnValue({ promise: Promise.resolve(fake.doc), destroy: vi.fn() });
    setup("/s/s1/?ver=e.pdf");
    const dialog = await viewer("e.pdf");
    await within(dialog).findByRole("region", { name: "Página del PDF" });
    return { dialog, ...fake };
  }

  const lastPage = (renderPage: ReturnType<typeof fakeDocument>["renderPage"]) =>
    renderPage.mock.calls.at(-1)?.[0];

  test("ir a página: Intro y salir del campo saltan; fuera de 1..N vuelve a la actual", async () => {
    const { dialog, renderPage } = await openPdf(12);
    const field = within(dialog).getByRole("textbox", { name: "Página" });
    expect(field).toHaveValue("1");
    expect(field).toHaveAttribute("inputmode", "numeric");
    expect(field).toHaveAccessibleDescription("de 12");

    // Intro salta y el campo conserva el foco.
    field.focus();
    fireEvent.change(field, { target: { value: "7" } });
    expect(lastPage(renderPage)).toBe(1);
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(lastPage(renderPage)).toBe(7));
    expect(field).toHaveValue("7");
    expect(field).toHaveFocus();
    expect(within(dialog).getByText("Página 7 de 12")).toBeInTheDocument();

    // Salir del campo también salta.
    fireEvent.change(field, { target: { value: " 12 " } });
    fireEvent.blur(field);
    await waitFor(() => expect(lastPage(renderPage)).toBe(12));
    expect(field).toHaveValue("12");
    expect(within(dialog).getByRole("button", { name: "Página siguiente" })).toBeDisabled();

    // Valores no válidos: vuelve en silencio a la página actual, sin errores.
    const calls = renderPage.mock.calls.length;
    for (const value of ["0", "13", "abc", "", "-2", "3.5", "1e1"]) {
      fireEvent.change(field, { target: { value } });
      fireEvent.keyDown(field, { key: "Enter" });
      expect(field).toHaveValue("12");
    }
    fireEvent.change(field, { target: { value: "99" } });
    fireEvent.blur(field);
    expect(field).toHaveValue("12");
    expect(renderPage.mock.calls.length).toBe(calls);
    expect(within(dialog).queryByRole("alert")).toBeNull();
    expect(field).not.toHaveAttribute("aria-invalid");

    // Las flechas siguen funcionando y actualizan el campo.
    fireEvent.click(within(dialog).getByRole("button", { name: "Página anterior" }));
    expect(field).toHaveValue("11");
    await waitFor(() => expect(lastPage(renderPage)).toBe(11));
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
    // Fuera del campo, ← sigue cambiando de archivo.
    fireEvent.keyDown(dialog, { key: "ArrowLeft" });
    await waitFor(() => expect(location()).toBe("/s/s1/?ver=d.zip"));
  });

  test("con una sola página no hay navegación de páginas ni campo", async () => {
    const { dialog } = await openPdf(1);
    const toolbar = within(dialog).getByRole("toolbar", { name: "Controles del PDF" });
    expect(within(toolbar).queryByRole("textbox")).toBeNull();
    expect(within(toolbar).queryByRole("button", { name: /^Página/ })).toBeNull();
    expect(within(toolbar).queryByText(/de 1/)).toBeNull();
    // El zoom sigue y el canvas conserva su nombre accesible.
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
  });
});
