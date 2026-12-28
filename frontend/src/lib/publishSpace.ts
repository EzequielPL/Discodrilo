/**
 * Publica en `html`, como la variable CSS `name`, los px que ocupa algo que flota al pie
 * (`measure`), para que lo demás que flota se ponga encima. Se vuelve a medir cuando
 * cambia de tamaño; la función devuelta lo deja en 0.
 */
export function publishSpace(name: string, element: Element, measure: () => number): () => void {
  const root = document.documentElement.style;
  const update = () => root.setProperty(name, `${Math.max(0, Math.ceil(measure()))}px`);
  update();
  window.addEventListener("resize", update);
  const observer = typeof ResizeObserver === "function" ? new ResizeObserver(update) : null;
  observer?.observe(element);
  return () => {
    window.removeEventListener("resize", update);
    observer?.disconnect();
    root.setProperty(name, "0px");
  };
}
