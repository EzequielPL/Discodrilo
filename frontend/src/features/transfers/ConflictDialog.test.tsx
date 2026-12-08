import { fireEvent, render, screen } from "@testing-library/react";
import { ConflictDialog, renamedExample, type ConflictChoice } from "./ConflictDialog";

const conflicts = ["a.pdf", "Docs/b.txt", "c"].map((path) => ({
  path,
  file: new File(["x"], path.split("/").at(-1) ?? path),
}));

function setup() {
  const onDone = vi.fn<(choices: ConflictChoice[]) => void>();
  const onCancel = vi.fn();
  render(
    <ConflictDialog conflicts={conflicts} shareName="peliculas" onDone={onDone} onCancel={onCancel} />,
  );
  return { onDone, onCancel };
}

describe("Diálogo de conflicto", () => {
  test("uno a uno, con advertencia de reemplazo sin papelera y foco en Renombrar", () => {
    const { onDone } = setup();
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Ya existe «a.pdf»");
    expect(screen.getByText("Conflicto 1 de 3")).toBeInTheDocument();
    expect(screen.getByText(/En «peliculas» ya hay un archivo/)).toBeInTheDocument();
    expect(screen.getByText(/el archivo anterior se pierde: no se guarda en la papelera/)).toBeInTheDocument();
    expect(screen.getByText(/«a \(1\)\.pdf»/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Renombrar" })).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: "Omitir" }));
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Ya existe «b.txt»");
    expect(screen.getByText(/En «Docs» ya hay/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Renombrar" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Reemplazar" }));

    // En el último no se ofrece «Aplicar a todos».
    expect(screen.queryByLabelText(/Aplicar a todos/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Renombrar" }));
    expect(onDone).toHaveBeenCalledWith(["skip", "replace", "rename"]);
  });

  test("«Aplicar a todos» decide los restantes de una vez", () => {
    const { onDone } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Renombrar" }));
    fireEvent.click(screen.getByLabelText("Aplicar a todos (2 conflictos)"));
    fireEvent.click(screen.getByRole("button", { name: "Reemplazar" }));
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledWith(["rename", "replace", "replace"]);
  });

  test("Cancelar subida no decide nada", () => {
    const { onDone, onCancel } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Cancelar subida" }));
    expect(onCancel).toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });

  test("ejemplo de nombre libre", () => {
    expect(renamedExample("informe.final.pdf")).toBe("informe.final (1).pdf");
    expect(renamedExample("LEEME")).toBe("LEEME (1)");
  });
});
