import { render, screen, waitFor } from "@testing-library/react";
import { apiError, mockApi } from "../../tests/utils";
import { App } from "./App";

test("sin sesión arranca en el login con la marca", async () => {
  mockApi({ "GET /me": apiError(401, "UNAUTHENTICATED", "Inicia sesión.") });
  render(<App />);
  expect(await screen.findByRole("heading", { name: "Bienvenido a Discodrilo" })).toBeInTheDocument();
  await waitFor(() => expect(document.title).toBe("Iniciar sesión — Discodrilo"));
  expect(screen.getByText("discodrilo")).toBeInTheDocument();
});
