import { screen, within } from "@testing-library/react";
import type { Entry, EntryPage, Share } from "@/types/api";
import type { MockReply } from "./utils";

// Datos y utilidades compartidas por las pruebas del explorador.

export function share(id: string, name: string, extra: Partial<Share> = {}): Share {
  return {
    id,
    name,
    kind: "folder",
    access: "edit",
    read_only: false,
    free_bytes: null,
    total_bytes: null,
    low_space: false,
    disk: null,
    inside: null,
    ...extra,
  };
}

export const SHARES = {
  shares: [
    share("s1", "peliculas"),
    share("s2", "archivos", { access: "view", read_only: true }),
    share("s3", "copias", { read_only: true }),
  ],
};

export const MODIFIED = "2026-03-14T10:30:00Z";

export function file(path: string, extra: Partial<Entry> = {}): Entry {
  const name = path.split("/").at(-1) ?? path;
  return {
    name,
    path,
    kind: "file",
    size: 1572864,
    modified: MODIFIED,
    mime: "application/pdf",
    symlink: false,
    disabled: false,
    ...extra,
  };
}

export function dir(path: string, extra: Partial<Entry> = {}): Entry {
  return file(path, { kind: "dir", size: null, mime: null, ...extra });
}

/** Una página como las del servidor: las carpetas primero y su recuento. */
export function page(entries: Entry[], extra: Partial<EntryPage> = {}): MockReply {
  const folders = entries.filter((entry) => entry.kind === "dir");
  const rest = entries.filter((entry) => entry.kind !== "dir");
  return {
    body: {
      path: "",
      entries: [...folders, ...rest],
      next_cursor: null,
      total: entries.length,
      folders: folders.length,
      ...extra,
    },
  };
}

/**
 * El virtualizador mide el contenedor con clientWidth/clientHeight, que en jsdom
 * valen 0: se les da un tamaño para que pinte filas.
 */
export function sizeVirtualizer() {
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
}

/** Simula una pantalla móvil (por debajo de 640px). */
export function stubCompactScreen() {
  beforeEach(() => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(max-width: 639px)",
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
  });
}

/** Tarjetas y filas de datos (sin la cabecera), en el orden del listado. */
export async function dataRows() {
  await screen.findAllByRole("gridcell");
  return screen
    .getAllByRole("row")
    .filter((row) => row.hasAttribute("data-index"));
}

export async function row(name: string) {
  const rows = await dataRows();
  const found = rows.find((item) => within(item).queryByText(name, { exact: true }));
  if (!found) throw new Error(`Sin fila ${name}`);
  return found;
}

/** Rutas de cada petición de mover a la papelera. */
export function trashRequests(calls: { method: string; path: string; body: unknown }[]) {
  return calls
    .filter((call) => call.method === "POST" && call.path.endsWith("/trash"))
    .map((call) => (call.body as { paths: string[] }).paths);
}

/** Región viva de avisos de éxito (polite) o de error (assertive). */
export function toasts(kind: "polite" | "assertive" = "polite") {
  return within(screen.getByTestId(`toasts-${kind}`));
}

/** Captura las descargas nativas (clic en un enlace temporal). */
export function captureDownloads() {
  const urls: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    urls.push(this.getAttribute("href") ?? "");
  });
  return urls;
}
