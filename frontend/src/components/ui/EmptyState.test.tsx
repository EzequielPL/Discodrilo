import { render, screen } from "@testing-library/react";
import { FolderOpen } from "lucide-react";
import { createRef } from "react";
import { EmptyState, ErrorState } from "./EmptyState";

test("estado vacío: título, texto, acción e icono decorativo", () => {
  const { container } = render(
    <EmptyState
      icon={FolderOpen}
      title="Esta carpeta está vacía"
      description="Arrastra archivos aquí."
      actions={<button type="button">Subir</button>}
    />,
  );
  expect(screen.getByRole("heading", { level: 2, name: "Esta carpeta está vacía" })).toBeVisible();
  expect(screen.getByText("Arrastra archivos aquí.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Subir" })).toBeVisible();
  // El icono no se anuncia y el contenedor no es una región viva.
  expect(container.querySelector("svg")?.closest("[aria-hidden='true']")).not.toBeNull();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
});

test("sin acciones no deja contenedor vacío; el título puede ser h1 y recibir el foco", () => {
  const ref = createRef<HTMLHeadingElement>();
  render(<EmptyState as="h1" icon={FolderOpen} title="Página no encontrada" headingRef={ref} />);
  const heading = screen.getByRole("heading", { level: 1, name: "Página no encontrada" });
  expect(ref.current).toBe(heading);
  expect(heading).toHaveAttribute("tabindex", "-1");
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});

test("ErrorState se anuncia como alerta", () => {
  render(<ErrorState icon={FolderOpen} title="Sin acceso" description="No tienes permiso." />);
  expect(screen.getByRole("alert")).toHaveTextContent("Sin accesoNo tienes permiso.");
});
