import {
  initialUploadsState,
  isActive,
  panelVisible,
  remainingSeconds,
  summarize,
  uploadsReducer,
  type UploadsAction,
  type UploadsState,
} from "./state";

function run(actions: UploadsAction[], state: UploadsState = initialUploadsState) {
  return actions.reduce(uploadsReducer, state);
}

const add: UploadsAction = {
  type: "add",
  uploads: [
    { id: "a", shareId: "s1", path: "Docs/a.pdf", size: 1000, policy: "fail" },
    { id: "b", shareId: "s1", path: "b.pdf", size: 3000, policy: "rename" },
  ],
};

describe("reducer del panel de subidas", () => {
  test("añadir pone en cola, toma el nombre y expande el panel", () => {
    const state = run([{ type: "minimize", minimized: true }, add]);
    expect(state.minimized).toBe(false);
    expect(state.items.map((item) => [item.name, item.status])).toEqual([
      ["a.pdf", "queued"],
      ["b.pdf", "queued"],
    ]);
  });

  test("una subida ya entera en el servidor entra sin archivo, aplicando la decisión", () => {
    const upload = { id: "a", shareId: "s1", path: "Docs/a.pdf", size: 1000, uploadId: "up1" };
    const state = run([
      { type: "minimize", minimized: true },
      { type: "adopt", upload: { ...upload, policy: "replace" }, conflict: "exists" },
    ]);
    expect(state.minimized).toBe(false);
    expect(state.items[0]).toMatchObject({
      name: "a.pdf",
      status: "resolving",
      uploadId: "up1",
      transferred: true,
      bytesSent: 1000,
      conflict: "exists",
    });
  });

  test("tras el cocodrilo, el panel se abre si una subida falla o choca, o si al acabar queda algo pendiente", () => {
    const small = run([
      add,
      { type: "start", id: "a" },
      { type: "start", id: "b" },
      { type: "minimize", minimized: true },
    ]);
    const complete = (id: string): UploadsAction => ({ type: "complete", id, finalPath: null });
    expect(run([complete("a"), complete("b")], small).minimized).toBe(true);
    const failed = run([{ type: "fail", id: "a", error: "Disco lleno" }], small);
    expect(failed.minimized).toBe(false);
    expect(run([{ type: "conflict", id: "a", conflict: "exists" }], small).minimized).toBe(false);
    // Oculto otra vez después del fallo: sigue así mientras la otra avanza.
    const again = run([{ type: "minimize", minimized: true }], failed);
    expect(run([{ type: "progress", id: "b", bytes: 10, at: 0 }], again).minimized).toBe(true);
    expect(run([complete("b")], again).minimized).toBe(false);
    expect(run([{ type: "remove", id: "b" }], again).minimized).toBe(false);
  });

  test("el panel cerrado sigue cerrado con el progreso y vuelve si una subida necesita al usuario", () => {
    expect(panelVisible(run([]))).toBe(false);
    expect(panelVisible(run([add]))).toBe(true);
    const hidden = run([add, { type: "start", id: "a" }, { type: "hide" }]);
    expect(panelVisible(hidden)).toBe(false);
    expect(hidden.items).toHaveLength(2);
    const quiet = run(
      [
        { type: "progress", id: "a", bytes: 10, at: 0 },
        { type: "complete", id: "a", finalPath: null },
      ],
      hidden,
    );
    expect(panelVisible(quiet)).toBe(false);
    expect(panelVisible(run([{ type: "fail", id: "a", error: "Disco lleno" }], hidden))).toBe(true);
    expect(panelVisible(run([{ type: "conflict", id: "a", conflict: "exists" }], hidden))).toBe(true);
    // El fallo de una subida que ya no está no lo trae de vuelta.
    expect(panelVisible(run([{ type: "fail", id: "z", error: "x" }], hidden))).toBe(false);
    expect(panelVisible(run([add], hidden))).toBe(true);
  });

  test("progreso: velocidad suavizada y tiempo restante", () => {
    let state = run([add, { type: "start", id: "a" }, { type: "progress", id: "a", bytes: 0, at: 0 }]);
    state = run([{ type: "progress", id: "a", bytes: 100, at: 500 }], state);
    // Menos de un segundo desde la muestra: se actualizan los bytes, no la velocidad.
    expect(state.items[0]).toMatchObject({ bytesSent: 100, speed: null });
    state = run([{ type: "progress", id: "a", bytes: 400, at: 2000 }], state);
    expect(state.items[0]?.speed).toBe(200);
    expect(remainingSeconds(state.items[0]!)).toBe(3);
    state = run([{ type: "progress", id: "a", bytes: 900, at: 3000 }], state);
    expect(state.items[0]?.speed).toBeCloseTo(200 * 0.7 + 500 * 0.3);
  });

  test("pausa, reanudación, error y reintento", () => {
    let state = run([add, { type: "start", id: "a" }, { type: "pause", id: "a" }]);
    expect(state.items[0]?.status).toBe("paused");
    state = run([{ type: "resume", id: "a" }], state);
    expect(state.items[0]?.status).toBe("queued");
    state = run([{ type: "start", id: "a" }, { type: "fail", id: "a", error: "Disco lleno" }], state);
    expect(state.items[0]).toMatchObject({ status: "error", error: "Disco lleno" });
    state = run([{ type: "retry", id: "a" }], state);
    expect(state.items[0]).toMatchObject({ status: "queued", error: null });
  });

  test("conflicto tras transferir, decisión y completado con otro nombre", () => {
    let state = run([
      add,
      { type: "start", id: "b" },
      { type: "created", id: "b", uploadId: "up-b" },
      { type: "verify", id: "b" },
    ]);
    expect(state.items[1]).toMatchObject({ status: "verifying", transferred: true, bytesSent: 3000 });
    state = run([{ type: "conflict", id: "b", conflict: "exists" }], state);
    expect(state.items[1]).toMatchObject({ status: "conflict", conflict: "exists" });
    state = run([{ type: "resolve", id: "b", policy: "replace" }], state);
    expect(state.items[1]).toMatchObject({ status: "resolving", policy: "replace" });
    state = run([{ type: "complete", id: "b", finalPath: "b (1).pdf" }], state);
    expect(state.items[1]).toMatchObject({ status: "completed", finalPath: "b (1).pdf", conflict: null });
  });

  test("resumen, limpiar completadas, quitar y reiniciar", () => {
    let state = run([add, { type: "complete", id: "a", finalPath: "Docs/a.pdf" }]);
    expect(summarize(state.items)).toMatchObject({ total: 2, completed: 1, active: 1, bytesSent: 1000, bytesTotal: 4000 });
    expect(state.items.map(isActive)).toEqual([false, true]);
    state = run([{ type: "clear-completed" }], state);
    expect(state.items.map((item) => item.id)).toEqual(["b"]);
    state = run([{ type: "remove", id: "b" }], state);
    expect(state.items).toEqual([]);
    expect(run([add, { type: "reset" }])).toBe(initialUploadsState);
  });

  test("las acciones sobre un id desconocido no cambian el estado", () => {
    const state = run([add]);
    expect(uploadsReducer(state, { type: "pause", id: "x" })).toBe(state);
  });
});
