import { createEvent, fireEvent, render, screen } from "@testing-library/react";
import { PasswordField, TextField } from "./Field";

describe("PasswordField (ADR 0027 §135)", () => {
  test("se ve y se oculta sin enviar el formulario ni perder lo escrito", () => {
    const submit = vi.fn();
    render(
      <form onSubmit={submit}>
        <PasswordField label="Contraseña" autoComplete="current-password" />
      </form>,
    );
    const input = screen.getByLabelText("Contraseña");
    fireEvent.change(input, { target: { value: "secreta" } });
    expect(input).toHaveAttribute("type", "password");

    const show = screen.getByRole("button", { name: "Mostrar contraseña" });
    expect(show).toHaveAttribute("aria-controls", input.id);
    fireEvent.click(show);
    expect(input).toHaveAttribute("type", "text");
    expect(input).toHaveValue("secreta");
    // Sin corrector ni mayúscula inicial mientras es texto.
    expect(input).toHaveAttribute("spellcheck", "false");
    expect(input).toHaveAttribute("autocapitalize", "none");
    expect(input).toHaveAttribute("autocomplete", "current-password");

    fireEvent.click(screen.getByRole("button", { name: "Ocultar contraseña" }));
    expect(input).toHaveAttribute("type", "password");
    expect(submit).not.toHaveBeenCalled();
  });

  test("pulsar el botón no le quita el foco al campo", () => {
    render(<PasswordField label="Contraseña" />);
    const button = screen.getByRole("button", { name: "Mostrar contraseña" });
    const press = createEvent.mouseDown(button);
    fireEvent(button, press);
    expect(press.defaultPrevented).toBe(true);
  });
});

test.each([
  ["TextField", TextField],
  ["PasswordField", PasswordField],
])("%s: el error sustituye a la ayuda (ADR 0027 §136)", (_name, Field) => {
  const { rerender } = render(<Field label="Clave" hint="Mínimo 8 caracteres." />);
  const input = screen.getByLabelText("Clave");
  expect(input).toHaveAccessibleDescription("Mínimo 8 caracteres.");
  expect(input).not.toHaveAttribute("aria-invalid");

  rerender(<Field label="Clave" hint="Mínimo 8 caracteres." error="Faltan caracteres." />);
  expect(input).toHaveAccessibleDescription("Faltan caracteres.");
  expect(input).toHaveAttribute("aria-invalid", "true");
  expect(screen.queryByText("Mínimo 8 caracteres.")).not.toBeInTheDocument();
});
