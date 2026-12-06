import { render, screen } from "@testing-library/react";
import { App } from "./App";

test("renderiza la marca", () => {
  render(<App />);
  expect(screen.getByRole("heading", { name: "discodrilo" })).toBeInTheDocument();
});
