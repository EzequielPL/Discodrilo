import type { AdminShare } from "@/types/api";
import { describeChanges } from "./permissions";

const share = (id: string, name: string, extra: Partial<AdminShare> = {}): AdminShare => ({
  id,
  name,
  kind: "folder",
  mount: "Disco D",
  path: name,
  disk: "Disco D",
  contained_in: [],
  available: true,
  read_only: false,
  last_seen_at: "2026-12-06T10:00:00Z",
  ...extra,
});

describe("describeChanges", () => {
  const fotos = share("f", "Fotos");
  const docs = share("d", "Documentos");

  test("un cambio, según lo que gana o pierde", () => {
    const text = (before: "none" | "view" | "edit", after: "none" | "view" | "edit") =>
      describeChanges("pablo", [fotos], { f: before }, { f: after });
    expect(text("edit", "none")).toBe("pablo dejará de ver «Fotos»");
    expect(text("edit", "view")).toBe("pablo solo podrá ver «Fotos»");
    expect(text("none", "view")).toBe("pablo podrá ver «Fotos»");
    expect(text("view", "edit")).toBe("pablo podrá editar «Fotos»");
  });

  test("varios: lo que pierde, primero; con más de dos iguales, cuántos", () => {
    const more = ["Música", "Series", "Trabajo"].map((name) => share(name, name));
    expect(
      describeChanges(
        "pablo",
        [docs, fotos, ...more],
        { f: "edit" },
        { d: "edit", f: "none", Música: "view", Series: "view", Trabajo: "view" },
      ),
    ).toBe("pablo dejará de ver «Fotos», podrá ver 3 carpetas y podrá editar «Documentos»");
  });

  test("cuenta el acceso por el disco que la contiene", () => {
    const disk = share("e", "Disco E", { kind: "disk" });
    const inside = share("f", "Fotos", { contained_in: ["e"] });
    // Sigue llegando por el disco.
    expect(
      describeChanges("pablo", [disk, inside], { e: "edit", f: "edit" }, { e: "edit", f: "none" }),
    ).toBe("pablo tendrá el mismo acceso a «Fotos»");
  });

  test("editar una de solo lectura no da más que verla", () => {
    const readOnly = share("f", "Fotos", { read_only: true });
    expect(describeChanges("pablo", [readOnly], {}, { f: "edit" })).toBe("pablo podrá ver «Fotos»");
    expect(describeChanges("pablo", [readOnly], { f: "view" }, { f: "edit" })).toBe(
      "pablo tendrá el mismo acceso a «Fotos»",
    );
  });
});
