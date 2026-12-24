import { onlineManager } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { apiError, mockApi, renderApp, userMe } from "../../tests/utils";
import { App } from "./App";

test("sin sesión arranca en el login con la marca", async () => {
  mockApi({ "GET /me": apiError(401, "UNAUTHENTICATED", "Inicia sesión.") });
  render(<App />);
  expect(await screen.findByRole("heading", { name: "Bienvenido a Discodrilo" })).toBeInTheDocument();
  await waitFor(() => expect(document.title).toBe("Iniciar sesión — Discodrilo"));
  expect(screen.getByRole("img", { name: "discodrilo" })).toBeInTheDocument();
});

test("aunque el navegador diga que no hay conexión, se pide y se muestra el error de red", async () => {
  const { calls, fetchMock } = mockApi({ "GET /me": { body: userMe } });
  onlineManager.setOnline(false);
  try {
    renderApp("/");
    await waitFor(() => expect(calls.some((call) => call.path === "/shares")).toBe(true));
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    fireEvent.click(await screen.findByRole("button", { name: "Reintentar" }));
    expect(await screen.findByText("Servidor inalcanzable")).toBeInTheDocument();
  } finally {
    onlineManager.setOnline(true);
  }
});
