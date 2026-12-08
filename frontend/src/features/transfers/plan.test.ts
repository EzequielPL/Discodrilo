import { mockApi } from "../../../tests/utils";
import { lacksSpace, PLAN_BATCH, PLAN_MAX_BYTES, planUpload } from "./plan";
import { fingerprintOf } from "./resume";

function picked(names: string[]) {
  return names.map((name) => ({ file: new File(["12345"], name, { lastModified: 7 }), relativePath: name }));
}

afterEach(() => localStorage.clear());

describe("plan de subida", () => {
  test("trocea en llamadas de 10000 archivos y suma el total", async () => {
    const { calls } = mockApi({
      "POST /shares/s1/upload-plan": (init) => {
        const body = JSON.parse(String(init.body)) as { files: { path: string; size: number }[] };
        return {
          body: {
            files: body.files.map((item) => ({ path: item.path, status: "ok" })),
            total_size: body.files.length * 5,
            free_space: 100000,
          },
        };
      },
    });
    const names = Array.from({ length: PLAN_BATCH + 1 }, (_, i) => `f${i}.txt`);
    const result = await planUpload("s1", "Docs", picked(names));
    const sizes = calls.map((call) => (call.body as { files: unknown[] }).files.length);
    expect(sizes).toEqual([PLAN_BATCH, 1]);
    expect(result.ready).toHaveLength(PLAN_BATCH + 1);
    expect(result.totalSize).toBe((PLAN_BATCH + 1) * 5);
    expect(lacksSpace(result)).toBe(false);
  });

  test("con rutas largas trocea también por tamaño del JSON (≤ 4 MiB por llamada)", async () => {
    const { calls } = mockApi({
      "POST /shares/s1/upload-plan": (init) => {
        const body = JSON.parse(String(init.body)) as { files: { path: string; size: number }[] };
        return {
          body: {
            files: body.files.map((item) => ({ path: item.path, status: "ok" })),
            total_size: 0,
            free_space: null,
          },
        };
      },
    });
    // 10000 rutas de ~1 KB (4 carpetas de 250 caracteres con tildes): ~10 MB en una sola llamada.
    const folder = "á".repeat(125).concat("b".repeat(125));
    const deep = `${folder}/${folder}/${folder}/${folder}`;
    const names = Array.from({ length: PLAN_BATCH }, (_, i) => `${deep}/${i}.txt`);
    const result = await planUpload("s1", "", picked(names));
    expect(calls.length).toBeGreaterThan(2);
    for (const call of calls) {
      expect(new TextEncoder().encode(JSON.stringify(call.body)).length).toBeLessThanOrEqual(PLAN_MAX_BYTES);
    }
    const sent = calls.flatMap((call) => (call.body as { files: { path: string }[] }).files.map((f) => f.path));
    expect(sent).toEqual(names);
    expect(result.ready).toHaveLength(PLAN_BATCH);
  });

  test("clasifica por estado; un in_progress que este navegador puede reanudar se sube", async () => {
    mockApi({
      "POST /shares/s1/upload-plan": {
        body: {
          files: [
            { path: "a", status: "ok" },
            { path: "b", status: "exists" },
            { path: "c", status: "in_progress" },
            { path: "d", status: "in_progress" },
            { path: "e", status: "excluded" },
          ],
          total_size: 25,
          free_space: 10,
        },
      },
    });
    const files = picked(["a", "b", "c", "d", "e"]);
    localStorage.setItem(`tus::${fingerprintOf("s1", "c", files[2]!.file)}::123`, "{}");
    const result = await planUpload("s1", "", files, 2);
    expect(result.ready.map((item) => item.path)).toEqual(["a", "c"]);
    expect(result.conflicts.map((item) => item.path)).toEqual(["b"]);
    expect(result.rejected).toEqual([
      { path: "d", reason: "Ya hay una subida en curso hacia este destino" },
      { path: "e", reason: "Archivo oculto o de sistema: no se sube" },
    ]);
    expect(result.excluded).toBe(2);
    expect(lacksSpace(result)).toBe(true);
  });
});
