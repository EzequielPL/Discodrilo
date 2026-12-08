import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { TOAST_DURATION, ToastProvider, useToast } from "./Toast";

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

afterEach(() => vi.useRealTimers());

test("las regiones vivas existen antes del aviso: éxito polite, error assertive", () => {
  const { polite, assertive } = renderToasts();
  expect(polite).toHaveAttribute("aria-live", "polite");
  expect(assertive).toHaveAttribute("aria-live", "assertive");
  expect(polite).toBeEmptyDOMElement();

  fireEvent.click(screen.getByRole("button", { name: "ok" }));
  fireEvent.click(screen.getByRole("button", { name: "ko" }));
  expect(polite).toHaveTextContent("Hecho: Guardado.");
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
  expect(within(polite).getAllByText("Guardado.")).toHaveLength(1);

  act(() => vi.advanceTimersByTime(TOAST_DURATION.success));
  expect(polite).toBeEmptyDOMElement();
  // Los errores se quedan más tiempo.
  expect(assertive).toHaveTextContent("Ha fallado.");
  act(() => vi.advanceTimersByTime(TOAST_DURATION.error - TOAST_DURATION.success));
  expect(assertive).toBeEmptyDOMElement();
});
