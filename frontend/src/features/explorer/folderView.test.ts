import { act, renderHook } from "@testing-library/react";
import { useFolderView } from "./folderView";

const KEY = "discodrilo:vista-carpetas";

describe("vista de las carpetas", () => {
  beforeEach(() => localStorage.clear());

  test("empieza en Cuadrícula y recuerda la elegida", () => {
    const { result, unmount } = renderHook(useFolderView);
    expect(result.current[0]).toBe("cuadricula");
    act(() => result.current[1]("lista"));
    expect(result.current[0]).toBe("lista");
    expect(localStorage.getItem(KEY)).toBe("lista");
    unmount();
    expect(renderHook(useFolderView).result.current[0]).toBe("lista");
  });

  test("un valor desconocido cuenta como Cuadrícula", () => {
    localStorage.setItem(KEY, "mosaico");
    expect(renderHook(useFolderView).result.current[0]).toBe("cuadricula");
  });

  test("con el almacenamiento bloqueado se puede cambiar igualmente", () => {
    const blocked = () => {
      throw new DOMException("bloqueado", "SecurityError");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
    try {
      const { result } = renderHook(useFolderView);
      expect(result.current[0]).toBe("cuadricula");
      act(() => result.current[1]("lista"));
      expect(result.current[0]).toBe("lista");
    } finally {
      vi.restoreAllMocks();
    }
  });
});
