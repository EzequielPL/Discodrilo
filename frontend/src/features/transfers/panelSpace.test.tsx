import { render, screen } from "@testing-library/react";
import { useRef } from "react";
import { usePublishPanelSpace, useUploadPanelSpace } from "./panelSpace";

function Panel({ shown }: { shown: boolean }) {
  const ref = useRef<HTMLElement>(null);
  usePublishPanelSpace(ref, shown);
  return <section ref={ref} data-testid="panel" />;
}

function Space() {
  return <output data-testid="espacio">{useUploadPanelSpace()}</output>;
}

describe("espacio del panel de subidas (ADR 0027 §58)", () => {
  test("publica lo que ocupa abajo mientras se muestra y vuelve a 0 al ocultarse", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      top: window.innerHeight - 180.4,
    } as DOMRect);
    const { rerender } = render(
      <>
        <Panel shown />
        <Space />
      </>,
    );
    expect(screen.getByTestId("espacio")).toHaveTextContent("181");
    expect(document.documentElement.style.getPropertyValue("--upload-panel-space")).toBe("181px");

    rerender(
      <>
        <Panel shown={false} />
        <Space />
      </>,
    );
    expect(screen.getByTestId("espacio")).toHaveTextContent("0");
    expect(document.documentElement.style.getPropertyValue("--upload-panel-space")).toBe("0px");
  });
});
