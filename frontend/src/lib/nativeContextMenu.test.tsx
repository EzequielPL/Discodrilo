import { createEvent, fireEvent, render, screen } from "@testing-library/react";
import { App } from "@/app/App";
import { apiError, mockApi } from "../../tests/utils";
import { blockNativeContextMenu } from "./nativeContextMenu";

/** Clic derecho; devuelve si el navegador llega a mostrar su menú. */
function nativeMenu(element: Element, pointerType?: string): boolean {
  const event = createEvent.contextMenu(element);
  if (pointerType !== undefined) Object.defineProperty(event, "pointerType", { value: pointerType });
  return fireEvent(element, event);
}

describe("menú contextual del navegador (ADR 0027 §94)", () => {
  let unblock: () => void;
  beforeEach(() => {
    unblock = blockNativeContextMenu();
  });
  afterEach(() => unblock());

  test("no sale en la página, los enlaces, los botones ni las casillas", () => {
    render(
      <main>
        <a href="/">Enlace</a>
        <button type="button">Botón</button>
        <input type="checkbox" />
      </main>,
    );
    expect(nativeMenu(document.body)).toBe(false);
    expect(nativeMenu(screen.getByRole("link"))).toBe(false);
    expect(nativeMenu(screen.getByRole("button"), "mouse")).toBe(false);
    expect(nativeMenu(screen.getByRole("checkbox"))).toBe(false);
  });

  test("se conserva en los campos de texto y con la pulsación larga del dedo", () => {
    render(
      <main>
        <input type="password" aria-label="Contraseña" />
        <input aria-label="Nombre" />
        <a href="/">Enlace</a>
      </main>,
    );
    expect(nativeMenu(screen.getByLabelText("Contraseña"))).toBe(true);
    expect(nativeMenu(screen.getByLabelText("Nombre"), "mouse")).toBe(true);
    expect(nativeMenu(screen.getByRole("link"), "touch")).toBe(true);
  });

  test("al retirarlo, vuelve", () => {
    unblock();
    expect(nativeMenu(document.body)).toBe(true);
    unblock = () => {};
  });
});

test("la aplicación lo quita desde el inicio de sesión, salvo en sus campos", async () => {
  mockApi({ "GET /me": apiError(401, "UNAUTHENTICATED", "Inicia sesión.") });
  render(<App />);
  expect(nativeMenu(await screen.findByRole("heading", { level: 1 }))).toBe(false);
  expect(nativeMenu(screen.getByLabelText("Contraseña"))).toBe(true);
});
