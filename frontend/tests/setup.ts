import "@testing-library/jest-dom/vitest";
import { setCsrfToken } from "@/lib/api";

// jsdom no implementa showModal/close de <dialog>.
if (typeof HTMLDialogElement !== "undefined" && !HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
}

// jsdom no implementa window.scrollTo (lo usa la lista de móvil, que se desplaza
// con la página): sin esto, cada prueba compacta ensucia la salida con un error.
window.scrollTo = () => {};

afterEach(() => {
  setCsrfToken(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
