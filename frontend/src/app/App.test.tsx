import { render, screen } from "@testing-library/react";
import { apiError, mockApi } from "../../tests/utils";
import { App } from "./App";

test("sin sesión arranca en el login con la marca", async () => {
  mockApi({ "GET /me": apiError(401, "UNAUTHENTICATED", "Inicia sesión.") });
  render(<App />);
  expect(await screen.findByRole("heading", { name: "Iniciar sesión" })).toBeInTheDocument();
  expect(screen.getByText("discodrilo")).toBeInTheDocument();
});
