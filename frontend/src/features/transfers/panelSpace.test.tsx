import { render } from "@testing-library/react";
import { useRef } from "react";
import { usePublishPanelSpace } from "./panelSpace";

function Panel({ shown }: { shown: boolean }) {
  const ref = useRef<HTMLElement>(null);
  usePublishPanelSpace(ref, shown);
  return <section ref={ref} />;
}

test("publica lo que ocupa el panel mientras se muestra, para los avisos, y vuelve a 0 al ocultarse", () => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    top: window.innerHeight - 180.4,
  } as DOMRect);
  const space = () => document.documentElement.style.getPropertyValue("--upload-panel-space");
  const { rerender } = render(<Panel shown />);
  expect(space()).toBe("181px");
  rerender(<Panel shown={false} />);
  expect(space()).toBe("0px");
});
