import { act, createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import { TOAST_ACTION_DURATION, TOAST_DURATION, TOAST_EXIT, ToastProvider, useToast } from "./Toast";

const onAction = vi.fn();

function Trigger() {
  const toast = useToast();
  return (
    <>
      <button type="button" onClick={() => toast.success("Guardado.")}>
        ok
      </button>
      <button type="button" onClick={() => toast.error("Ha fallado.")}>
        ko
      </button>
      <button
        type="button"
        onClick={() => toast.info("Hay algo nuevo.", { label: "Ver", onClick: onAction })}
      >
        info
      </button>
    </>
  );
}

function renderToasts() {
  render(
    <ToastProvider>
      <Trigger />
    </ToastProvider>,
  );
  return {
    polite: screen.getByTestId("toasts-polite"),
    assertive: screen.getByTestId("toasts-assertive"),
  };
}

const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));

/** Tarjeta del aviso con ese texto. */
const card = (region: HTMLElement) => region.firstElementChild as HTMLElement;

afterEach(() => {
  vi.useRealTimers();
  onAction.mockReset();
});

test("las regiones vivas existen antes del aviso: éxito e información polite, error assertive", () => {
  const { polite, assertive } = renderToasts();
  expect(polite).toHaveAttribute("aria-live", "polite");
  expect(assertive).toHaveAttribute("aria-live", "assertive");
  expect(polite).toBeEmptyDOMElement();

  fireEvent.click(screen.getByRole("button", { name: "ok" }));
  fireEvent.click(screen.getByRole("button", { name: "info" }));
  fireEvent.click(screen.getByRole("button", { name: "ko" }));
  expect(polite).toHaveTextContent("Hecho: Guardado.");
  expect(polite).toHaveTextContent("Aviso: Hay algo nuevo.");
  expect(assertive).toHaveTextContent("Error: Ha fallado.");
});

test("se apilan, se cierran solos y con su botón", () => {
  vi.useFakeTimers();
  const { polite, assertive } = renderToasts();
  fireEvent.click(screen.getByRole("button", { name: "ok" }));
  fireEvent.click(screen.getByRole("button", { name: "ok" }));
  fireEvent.click(screen.getByRole("button", { name: "ko" }));
  expect(within(polite).getAllByText("Guardado.")).toHaveLength(2);

  fireEvent.click(within(polite).getAllByRole("button", { name: "Cerrar aviso" })[0]!);
  advance(TOAST_EXIT);
  expect(within(polite).getAllByText("Guardado.")).toHaveLength(1);

  advance(TOAST_DURATION.success - TOAST_EXIT);
  advance(TOAST_EXIT);
  expect(polite).toBeEmptyDOMElement();
  // Los errores se quedan más tiempo.
  expect(assertive).toHaveTextContent("Ha fallado.");
  advance(TOAST_DURATION.error - TOAST_DURATION.success);
  advance(TOAST_EXIT);
  expect(assertive).toBeEmptyDOMElement();
});

describe("el tiempo se detiene y sigue por donde iba", () => {
  test.each([
    [
      "con el ratón encima",
      (toast: HTMLElement) => fireEvent.pointerEnter(toast, { pointerType: "mouse" }),
      (toast: HTMLElement) => fireEvent.pointerLeave(toast, { pointerType: "mouse" }),
    ],
    [
      "con el foco dentro",
      (toast: HTMLElement) => fireEvent.focus(within(toast).getByRole("button")),
      (toast: HTMLElement) => fireEvent.blur(within(toast).getByRole("button")),
    ],
  ])("%s", (_, pause, resume) => {
    vi.useFakeTimers();
    const { polite } = renderToasts();
    fireEvent.click(screen.getByRole("button", { name: "ok" }));
    const bar = () => within(polite).getByTestId("toast-tiempo").style.animationPlayState;
    expect(bar()).toBe("running");

    advance(TOAST_DURATION.success - 1000);
    pause(card(polite));
    expect(bar()).toBe("paused");
    advance(60_000);
    expect(polite).toHaveTextContent("Guardado.");

    resume(card(polite));
    advance(900);
    expect(bar()).toBe("running");
    advance(100);
    advance(TOAST_EXIT);
    expect(polite).toBeEmptyDOMElement();
  });

  test("con la pestaña oculta", () => {
    vi.useFakeTimers();
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    const { polite } = renderToasts();
    fireEvent.click(screen.getByRole("button", { name: "ok" }));
    advance(60_000);
    expect(polite).toHaveTextContent("Guardado.");
    hidden.mockReturnValue(false);
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    advance(TOAST_DURATION.success);
    advance(TOAST_EXIT);
    expect(polite).toBeEmptyDOMElement();
    hidden.mockRestore();
  });
});

test("con una acción se queda más tiempo", () => {
  vi.useFakeTimers();
  const { polite } = renderToasts();
  fireEvent.click(screen.getByRole("button", { name: "info" }));
  expect(within(polite).getByTestId("toast-tiempo").style.animationDuration).toBe(
    `${TOAST_ACTION_DURATION}ms`,
  );
  advance(TOAST_ACTION_DURATION - 1);
  advance(TOAST_EXIT);
  expect(polite).toHaveTextContent("Hay algo nuevo.");
  advance(1);
  advance(TOAST_EXIT);
  expect(polite).toBeEmptyDOMElement();
});

test("la acción se ejecuta una vez, aunque se pulse dos, y cierra el aviso", () => {
  vi.useFakeTimers();
  const { polite } = renderToasts();
  fireEvent.click(screen.getByRole("button", { name: "info" }));
  fireEvent.click(within(polite).getByRole("button", { name: "Ver" }));
  fireEvent.click(within(polite).getByRole("button", { name: "Ver" }));
  expect(onAction).toHaveBeenCalledOnce();
  advance(TOAST_EXIT);
  expect(polite).toBeEmptyDOMElement();
});

describe("deslizar con el dedo", () => {
  function swipe(toast: HTMLElement, distance: number, pointerType = "touch") {
    Object.defineProperty(toast, "offsetWidth", { value: 300 });
    // jsdom no lleva `pointerType` ni `clientX` en estos eventos.
    const fire = (name: "pointerDown" | "pointerMove" | "pointerUp", clientX: number) => {
      const event = createEvent[name](toast);
      Object.defineProperties(event, {
        pointerType: { value: pointerType },
        clientX: { value: clientX },
      });
      fireEvent(toast, event);
    };
    fire("pointerDown", 100);
    fire("pointerMove", 100 + distance);
    fire("pointerUp", 100 + distance);
  }

  test.each([
    ["mucho, a cualquier lado, lo cierra", -150, "touch", true],
    ["poco, vuelve a su sitio", 40, "touch", false],
    ["con el ratón no hace nada: se puede seleccionar el texto", 150, "mouse", false],
  ])("%s", (_, distance, pointerType, closed) => {
    vi.useFakeTimers();
    const { polite } = renderToasts();
    fireEvent.click(screen.getByRole("button", { name: "ok" }));
    swipe(card(polite), distance, pointerType);
    if (!closed) expect(card(polite).style.translate).toBe("");
    advance(TOAST_EXIT);
    expect(polite.childElementCount).toBe(closed ? 0 : 1);
  });
});
