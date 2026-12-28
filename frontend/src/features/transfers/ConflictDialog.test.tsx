import { fireEvent, render, screen } from "@testing-library/react";
import { ConflictDialog, renamedExample, type ConflictChoice } from "./ConflictDialog";
import type { Conflict } from "./plan";

const conflicts = ["a.pdf", "Docs/b.txt", "c"].map((path) => ({
  path,
  file: new File(["x"], path.split("/").at(-1) ?? path, {
    lastModified: new Date(2026, 10, 28, 9, 30).getTime(),
  }),
  existing: { size: 96_563, modified: new Date(2026, 10, 27, 7).toISOString() },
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
  test("uno a uno, comparando los dos archivos y con el foco en la opción segura", () => {
    const { onDone } = setup();
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Ya existe «a.pdf»");
    expect(screen.getByText("Conflicto 1 de 3")).toBeInTheDocument();
    expect(screen.getByText("Ya está en «peliculas»").parentElement).toHaveTextContent(
      /94,3 KB · 27 nov 2026$/,
    );
    expect(screen.getByText("El que subes").parentElement).toHaveTextContent(/1 B · 28 nov 2026$/);
    const keepBoth = screen.getByRole("button", { name: /^Guardar los dos/ });
    expect(keepBoth).toHaveFocus();
    expect(keepBoth).toHaveAccessibleName("Guardar los dos El nuevo se llamará «a (1).pdf».");
    expect(screen.getByRole("button", { name: /^Reemplazar/ })).toHaveAccessibleName(
      "Reemplazar el que está Se pierde para siempre: no pasa por la papelera.",
    );

    fireEvent.click(screen.getByRole("button", { name: /^No subirlo/ }));
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Ya existe «b.txt»");
    expect(screen.getByText("Ya está en «Docs»")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Guardar los dos/ })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: /^Reemplazar el que está/ }));

    // En el último no se ofrece «Aplicar a todos».
    expect(screen.queryByLabelText(/Aplicar a todos/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Guardar los dos/ }));
    expect(onDone).toHaveBeenCalledWith(["skip", "replace", "rename"]);
  });

  test("«Aplicar a todos» decide los restantes de una vez", () => {
    const { onDone } = setup();
    fireEvent.click(screen.getByRole("button", { name: /^Guardar los dos/ }));
    fireEvent.click(screen.getByLabelText("Aplicar a todos (2 conflictos)"));
    fireEvent.click(screen.getByRole("button", { name: /^Reemplazar el que está/ }));
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledWith(["rename", "replace", "replace"]);
  });

  test("un doble clic decide solo el conflicto que se ve", () => {
    const { onDone } = setup();
    const replace = () => screen.getByRole("button", { name: /^Reemplazar el que está/ });
    fireEvent.click(replace(), { detail: 1 });
    fireEvent.click(replace(), { detail: 2 });
    expect(screen.getByText("Conflicto 2 de 3")).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
  });

  test("Cancelar subida no decide nada", () => {
    const { onDone, onCancel } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Cancelar subida" }));
    expect(onCancel).toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });

  test("del mismo día, dice también la hora; «hoy», si uno es de hoy; sin datos, no inventa", () => {
    const file = new File(["x"], "a.pdf", { lastModified: new Date(2026, 10, 27, 18, 5).getTime() });
    const box = (label: RegExp | string) => screen.getByText(label).parentElement;
    const show = (conflict: Conflict) =>
      render(<ConflictDialog conflicts={[conflict]} shareName="p" onDone={vi.fn()} onCancel={vi.fn()} />);
    const existing = { size: 1, modified: new Date(2026, 10, 27, 7).toISOString() };

    const first = show({ path: "a.pdf", file, existing });
    expect(box("El que subes")).toHaveTextContent(/27 nov 2026, 18:05$/);
    expect(box(/Ya está en/)).toHaveTextContent(/27 nov 2026, 7:00$/);
    first.unmount();

    const second = show({ path: "a.pdf", file: new File(["x"], "a.pdf"), existing });
    expect(box("El que subes")).toHaveTextContent(/1 B · hoy$/);
    second.unmount();

    show({ path: "a.pdf", file, existing: null });
    expect(screen.queryByText(/Ya está en/)).not.toBeInTheDocument();
    expect(screen.getByText(/En «p» ya hay un archivo con este nombre/)).toBeInTheDocument();
  });

  test("ejemplo de nombre libre", () => {
    expect(renamedExample("informe.final.pdf")).toBe("informe.final (1).pdf");
    expect(renamedExample("LEEME")).toBe("LEEME (1)");
  });
});
