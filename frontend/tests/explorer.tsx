import { screen, within } from "@testing-library/react";
import type { Entry, EntryPage } from "@/types/api";
import type { MockReply } from "./utils";

// Datos y utilidades compartidas por las pruebas del explorador.

export const SHARES = {
  shares: [
    { id: "s1", name: "peliculas", access: "edit", read_only: false, free_bytes: null },
    { id: "s2", name: "archivos", access: "view", read_only: true, free_bytes: null },
    { id: "s3", name: "copias", access: "edit", read_only: true, free_bytes: null },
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

export function page(entries: Entry[], extra: Partial<EntryPage> = {}): MockReply {
  return { body: { path: "", entries, next_cursor: null, total: entries.length, ...extra } };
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

/** Filas de datos (sin la cabecera). */
export async function dataRows() {
  const grid = await screen.findByRole("grid");
  await within(grid).findAllByRole("gridcell");
  return within(grid)
    .getAllByRole("row")
    .filter((row) => row.hasAttribute("data-index"));
}

export async function row(name: string) {
  const rows = await dataRows();
  const found = rows.find((item) => within(item).queryByText(name, { exact: true }));
  if (!found) throw new Error(`Sin fila ${name}`);
  return found;
}

/** Región viva de avisos de éxito (polite) o de error (assertive). */
export function toasts(kind: "polite" | "assertive" = "polite") {
  return within(screen.getByTestId(`toasts-${kind}`));
}
