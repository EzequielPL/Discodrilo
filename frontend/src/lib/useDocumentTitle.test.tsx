import { render } from "@testing-library/react";
import { useDocumentTitle } from "./useDocumentTitle";

function Title({ title, priority }: { title: string; priority?: number }) {
  useDocumentTitle(title, priority);
  return null;
}

describe("título de la pestaña", () => {
  test("«<página> — Discodrilo»; lo superpuesto gana aunque se monte antes, y al quitarlo vuelve el de debajo", () => {
    const view = render(<Title title="Inicio" />);
    expect(document.title).toBe("Inicio — Discodrilo");

    // Los efectos del hijo (visor) corren antes que los del padre (carpeta).
    view.rerender(
      <>
        <Title title="foto.png" priority={1} />
        <Title title="Fotos" />
      </>,
    );
    expect(document.title).toBe("foto.png — Discodrilo");
    view.rerender(<Title title="Fotos" />);
    expect(document.title).toBe("Fotos — Discodrilo");
    view.unmount();
    expect(document.title).toBe("Discodrilo");
  });
});
