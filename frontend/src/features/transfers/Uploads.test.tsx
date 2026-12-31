import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { UploadInfo, UploadPlanStatus } from "@/types/api";
import {
  dataRows,
  dir,
  file as fileEntry,
  page,
  SHARES,
  sizeVirtualizer,
  stubCompactScreen,
} from "../../../tests/explorer";
import { apiError, mockApi, renderApp, userMe, type MockReply } from "../../../tests/utils";
import { CHUNK_SIZE, MAX_CONCURRENT_UPLOADS, RETRY_DELAYS } from "./UploadsProvider";

// tus-js-client simulado: cada instancia se guarda para dirigir sus callbacks.
const tus = vi.hoisted(() => ({
  instances: [] as FakeUpload[],
  /** Lo que recuerda el navegador del mismo archivo y destino. */
  previous: [] as { uploadUrl: string; metadata: Record<string, string> }[],
}));

interface FakeOptions {
  endpoint: string;
  chunkSize: number;
  retryDelays: number[];
  metadata: Record<string, string>;
  uploadUrl?: string | null;
  removeFingerprintOnSuccess: boolean;
  onAfterResponse: (request: { getMethod(): string }, response: { getStatus(): number }) => void;
  onShouldRetry: (error: unknown) => boolean;
  onBeforeRequest: (request: { getMethod(): string; setHeader(k: string, v: string): void }) => void;
  onUploadUrlAvailable: () => void;
  onProgress: (sent: number, total: number) => void;
  onSuccess: (payload: unknown) => void;
  onError: (error: unknown) => void;
}

interface FakeUpload {
  file: File;
  options: FakeOptions;
  url: string | null;
  starts: number;
  aborts: boolean[];
}

vi.mock("tus-js-client", () => ({
  Upload: class {
    file: File;
    options: FakeOptions;
    url: string | null = null;
    starts = 0;
    aborts: boolean[] = [];
    constructor(file: File, options: FakeOptions) {
      this.file = file;
      this.options = options;
      tus.instances.push(this as unknown as FakeUpload);
    }
    start() {
      this.starts += 1;
    }
    abort(terminate = false) {
      this.aborts.push(terminate);
      return Promise.resolve();
    }
    findPreviousUploads() {
      return Promise.resolve(tus.previous);
    }
    resumeFromPreviousUpload() {}
  },
}));

sizeVirtualizer();

beforeEach(() => {
  tus.instances.length = 0;
  tus.previous.length = 0;
  localStorage.clear();
});

const ROOT = [dir("Documentos"), fileEntry("informe.pdf")];

type Routes = Parameters<typeof mockApi>[0];

function setup(routes: Routes = {}, route = "/s/s1/Documentos") {
  const mock = mockApi({
    "GET /me": { body: userMe },
    "GET /shares": { body: SHARES },
    "GET /shares/s1/entries": page(ROOT),
    "GET /shares/s2/entries": page(ROOT),
    ...routes,
  });
  return { ...mock, ...renderApp(route) };
}

/** Respuesta del plan con un estado por archivo, en el orden de la petición. */
function plan(statuses: Record<string, UploadPlanStatus>, freeSpace: number | null = null) {
  return (init: RequestInit): MockReply => {
    const body = JSON.parse(String(init.body)) as { files: { path: string; size: number }[] };
    return {
      body: {
        files: body.files.map((item) => {
          const status = statuses[item.path] ?? "ok";
          const existing =
            status === "exists" ? { size: 2048, modified: "2026-11-27T07:00:00Z" } : null;
          return { path: item.path, status, existing };
        }),
        total_size: body.files.reduce((sum, item) => sum + item.size, 0),
        free_space: freeSpace,
      },
    };
  };
}

function info(extra: Partial<UploadInfo> = {}): MockReply {
  return {
    body: {
      id: "up1",
      share_id: "s1",
      path: "Documentos/nuevo.pdf",
      length: 5,
      offset: 5,
      state: "completed",
      policy: "fail",
      final_path: "Documentos/nuevo.pdf",
      conflict: null,
      ...extra,
    } satisfies UploadInfo,
  };
}

function makeFile(name: string, content = "hola!") {
  return new File([content], name, { type: "application/pdf", lastModified: 1 });
}

/** Elige archivos con el menú Subir › Archivos. */
async function pickFiles(files: File[], testId = "subir-archivos") {
  await dataRows();
  fireEvent.click(screen.getByRole("button", { name: "Subir" }));
  const menu = screen.getByRole("menu", { name: "Subir" });
  expect(within(menu).getByRole("menuitem", { name: "Archivos" })).toHaveFocus();
  fireEvent.click(
    within(menu).getByRole("menuitem", { name: testId === "subir-archivos" ? "Archivos" : "Carpeta" }),
  );
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  fireEvent.change(screen.getByTestId(testId), { target: { files } });
}

async function startedUpload(index = 0) {
  await waitFor(() => expect(tus.instances[index]?.starts).toBeGreaterThan(0));
  return tus.instances[index]!;
}

function create(upload: FakeUpload, id: string) {
  act(() => {
    upload.url = `http://localhost:3000/api/v1/uploads/${id}`;
    upload.options.onUploadUrlAvailable();
  });
}

/** Clave con la que tus-js-client guarda la subida de `makeFile(name)` en Documentos. */
function storedKey(name: string) {
  return `tus::discodrilo::s1::Documentos/${name}::5::1::abc`;
}

function store(key: string, id: string) {
  localStorage.setItem(
    key,
    JSON.stringify({ uploadUrl: `http://localhost:3000/api/v1/uploads/${id}` }),
  );
}

function succeed(upload: FakeUpload) {
  act(() => upload.options.onSuccess({}));
}

function fail(upload: FakeUpload, status: number | null, code?: string) {
  act(() =>
    upload.options.onError(
      status === null
        ? new Error("network")
        : {
            originalResponse: {
              getStatus: () => status,
              getBody: () => JSON.stringify({ error: { code, message: "x", request_id: "r" } }),
            },
          },
    ),
  );
}

function panel() {
  return within(screen.getByRole("region", { name: "Subidas" }));
}

describe("Subir › visibilidad por permiso", () => {
  test("menú Subir con Archivos y Carpeta solo con editar en un share escribible", async () => {
    setup();
    await dataRows();
    const button = screen.getByRole("button", { name: "Subir" });
    expect(button).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    const items = within(screen.getByRole("menu")).getAllByRole("menuitem");
    // En escritorio «Nueva carpeta» es un botón aparte de la barra (ADR 0027 §62).
    expect(items.map((item) => item.textContent)).toEqual(["Archivos", "Carpeta"]);
    fireEvent.keyDown(items[0]!, { key: "ArrowDown" });
    expect(items[1]).toHaveFocus();
    fireEvent.keyDown(items[1]!, { key: "ArrowDown" });
    expect(items[0]).toHaveFocus();
    fireEvent.keyDown(items[0]!, { key: "ArrowUp" });
    expect(items[1]).toHaveFocus();
    fireEvent.keyDown(items[1]!, { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(button).toHaveFocus();
    expect(screen.getByTestId("subir-carpeta")).toHaveAttribute("webkitdirectory");
  });

  test.each([
    ["ver", "/s/s2/"],
    ["editar en solo lectura", "/s/s3/"],
  ])("sin menú Subir ni overlay con %s", async (_, route) => {
    setup({ "GET /shares/s3/entries": page(ROOT) }, route);
    await dataRows();
    expect(screen.queryByRole("button", { name: "Subir" })).not.toBeInTheDocument();
    fireEvent.dragEnter(document, { dataTransfer: { types: ["Files"] } });
    expect(screen.queryByTestId("overlay-arrastre")).not.toBeInTheDocument();
  });

  test("con editar, arrastrar muestra el overlay y salir lo oculta", async () => {
    setup();
    await dataRows();
    fireEvent.dragEnter(document, { dataTransfer: { types: ["Files"] } });
    const overlay = screen.getByTestId("overlay-arrastre");
    expect(overlay).toHaveTextContent("Suelta para subir");
    // Destino legible: share › carpeta.
    expect(overlay).toHaveTextContent("a peliculas › Documentos");
    fireEvent.dragLeave(document, { dataTransfer: { types: ["Files"] } });
    expect(screen.queryByTestId("overlay-arrastre")).not.toBeInTheDocument();
  });

  describe("móvil", () => {
    stubCompactScreen();

    test("botón flotante de subida solo con editar, también con Nueva carpeta", async () => {
      setup();
      await dataRows();
      // En móvil «Nueva carpeta» sigue dentro de «Subir», no en la barra (ADR 0027 §62).
      expect(screen.queryByRole("button", { name: "Nueva carpeta" })).not.toBeInTheDocument();
      const fab = screen.getByRole("button", { name: "Subir" });
      fireEvent.click(fab);
      const items = within(screen.getByRole("menu")).getAllByRole("menuitem");
      expect(items.map((item) => item.textContent)).toEqual([
        "Subir archivos",
        "Subir carpeta",
        "Crear carpeta",
      ]);
      fireEvent.click(items[2]!);
      expect(screen.getByRole("dialog", { name: "Nueva carpeta" })).toBeInTheDocument();
    });

    test("sin editar no hay botón flotante", async () => {
      setup({}, "/s/s2/");
      await dataRows();
      expect(screen.queryByRole("button", { name: "Subir" })).not.toBeInTheDocument();
    });
  });
});

describe("Subir › flujo completo", () => {
  test("plan → tus con metadatos y CSRF → GET estado completed → listado recargado", async () => {
    const { calls } = setup({
      "POST /shares/s1/upload-plan": plan({}),
      "GET /uploads/up1": info(),
    });
    await pickFiles([makeFile("nuevo.pdf"), makeFile(".DS_Store"), makeFile("Thumbs.db")]);

    const upload = await startedUpload();
    const planCall = calls.find((call) => call.path === "/shares/s1/upload-plan");
    expect(planCall?.body).toEqual({ files: [{ path: "Documentos/nuevo.pdf", size: 5 }] });
    expect(planCall?.headers["X-CSRF-Token"]).toBe("csrf-luis");
    expect(upload.options.endpoint).toMatch(/\/api\/v1\/uploads$/);
    expect(upload.options.chunkSize).toBe(CHUNK_SIZE);
    expect(CHUNK_SIZE).toBe(8 * 1024 * 1024);
    expect(upload.options.metadata).toEqual({
      share_id: "s1",
      path: "Documentos/nuevo.pdf",
      policy: "fail",
      filename: "nuevo.pdf",
    });
    const setHeader = vi.fn();
    upload.options.onBeforeRequest({ getMethod: () => "PATCH", setHeader });
    expect(setHeader).toHaveBeenCalledWith("X-CSRF-Token", "csrf-luis");

    create(upload, "up1");
    act(() => upload.options.onProgress(2, 5));
    // El texto da bytes (el porcentaje lo da la barra).
    expect(panel().getByText(/^2 B de 5 B/)).toBeInTheDocument();
    expect(panel().getByRole("progressbar", { name: "Progreso de nuevo.pdf" })).toHaveAttribute(
      "aria-valuenow",
      "40",
    );

    const listings = () => calls.filter((call) => call.path === "/shares/s1/entries").length;
    const before = listings();
    succeed(upload);
    expect(await panel().findByText("Completada")).toBeInTheDocument();
    expect(calls.some((call) => call.method === "GET" && call.path === "/uploads/up1")).toBe(true);
    await waitFor(() => expect(listings()).toBeGreaterThan(before));
    expect(panel().getByText("Subidas: 1 de 1 completadas.")).toBeInTheDocument();

    fireEvent.click(panel().getByRole("button", { name: "Limpiar completadas" }));
    expect(screen.queryByRole("region", { name: "Subidas" })).not.toBeInTheDocument();
  });

  test("subida de carpeta: rutas relativas bajo la carpeta actual", async () => {
    const { calls } = setup({ "POST /shares/s1/upload-plan": plan({}) });
    const a = makeFile("a.jpg");
    Object.defineProperty(a, "webkitRelativePath", { value: "Viaje/2024/a.jpg" });
    const hidden = makeFile("b.jpg");
    Object.defineProperty(hidden, "webkitRelativePath", { value: "Viaje/.cache/b.jpg" });
    await pickFiles([a, hidden], "subir-carpeta");
    await startedUpload();
    expect(calls.find((call) => call.path === "/shares/s1/upload-plan")?.body).toEqual({
      files: [{ path: "Documentos/Viaje/2024/a.jpg", size: 5 }],
    });
  });

  test("soltar una carpeta la recorre y sube su contenido", async () => {
    const { calls } = setup({ "POST /shares/s1/upload-plan": plan({}) });
    await dataRows();
    const entry = (name: string) => ({
      name,
      isFile: true,
      isDirectory: false,
      file: (resolve: (file: File) => void) => resolve(makeFile(name)),
    });
    const folder = {
      name: "Viaje",
      isFile: false,
      isDirectory: true,
      createReader: () => {
        const batches = [[entry("a.jpg"), entry(".DS_Store")], []];
        return { readEntries: (resolve: (e: unknown[]) => void) => resolve(batches.shift() ?? []) };
      },
    };
    fireEvent.drop(document, {
      dataTransfer: {
        types: ["Files"],
        items: [{ kind: "file", webkitGetAsEntry: () => folder }],
        files: [],
      },
    });
    await startedUpload();
    expect(calls.find((call) => call.path === "/shares/s1/upload-plan")?.body).toEqual({
      files: [{ path: "Documentos/Viaje/a.jpg", size: 5 }],
    });
  });

  test("soltar algo que el navegador no puede leer avisa y no sube nada", async () => {
    const { calls } = setup({ "POST /shares/s1/upload-plan": plan({}) });
    await dataRows();
    const unreadable = {
      name: "roto.pdf",
      isFile: true,
      isDirectory: false,
      file: (_: unknown, reject: (error: Error) => void) => reject(new Error("NotReadableError")),
    };
    fireEvent.drop(document, {
      dataTransfer: {
        types: ["Files"],
        items: [{ kind: "file", webkitGetAsEntry: () => unreadable }],
        files: [],
      },
    });
    expect(await screen.findByText(/No se pudo leer lo que soltaste/)).toBeInTheDocument();
    expect(calls.some((call) => call.path === "/shares/s1/upload-plan")).toBe(false);
    expect(tus.instances).toHaveLength(0);
  });

  test("conflictos del plan: «Aplicar a todos» con Reemplazar y el resto sin conflicto", async () => {
    setup({
      "POST /shares/s1/upload-plan": plan({
        "Documentos/a.pdf": "exists",
        "Documentos/b.pdf": "exists",
      }),
    });
    await pickFiles([makeFile("a.pdf"), makeFile("b.pdf"), makeFile("c.pdf")]);
    const dialog = await screen.findByRole("dialog", { name: "Ya existe «a.pdf»" });
    expect(within(dialog).getByText("Ya está en «Documentos»").parentElement).toHaveTextContent(
      /2 KB · 27 nov 2026$/,
    );
    fireEvent.click(within(dialog).getByLabelText("Aplicar a todos (2 conflictos)"));
    fireEvent.click(within(dialog).getByRole("button", { name: /^Reemplazar el que está/ }));
    await waitFor(() => expect(tus.instances).toHaveLength(3));
    expect(tus.instances.map((u) => [u.options.metadata.path, u.options.metadata.policy])).toEqual([
      ["Documentos/c.pdf", "fail"],
      ["Documentos/a.pdf", "replace"],
      ["Documentos/b.pdf", "replace"],
    ]);
  });

  test("«No subirlo» no crea subida y «Guardar los dos» usa la política rename", async () => {
    setup({
      "POST /shares/s1/upload-plan": plan({
        "Documentos/a.pdf": "exists",
        "Documentos/b.pdf": "exists",
      }),
    });
    await pickFiles([makeFile("a.pdf"), makeFile("b.pdf")]);
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /^No subirlo/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: /^Guardar los dos/ }));
    await waitFor(() => expect(tus.instances).toHaveLength(1));
    expect(tus.instances[0]?.options.metadata).toMatchObject({
      path: "Documentos/b.pdf",
      policy: "rename",
    });
  });

  test("no subibles y falta de espacio se avisan antes de empezar", async () => {
    setup({
      "POST /shares/s1/upload-plan": plan(
        {
          "Documentos/bloqueado.pdf": "blocked",
          "Documentos/raro.pdf": "invalid",
          "Documentos/curso.pdf": "in_progress",
        },
        8,
      ),
    });
    await pickFiles([
      makeFile("ok.pdf"),
      makeFile("bloqueado.pdf"),
      makeFile("raro.pdf"),
      makeFile("curso.pdf"),
    ]);
    const dialog = await screen.findByRole("dialog", { name: "Revisar la subida" });
    expect(within(dialog).getByText("Se puede subir 1 archivo (5 B).")).toBeInTheDocument();
    expect(within(dialog).getByText(/la subida ocupa 20 B y quedan 8 B libres/)).toBeInTheDocument();
    expect(within(dialog).getByText("No se subirán 3 archivos:")).toBeInTheDocument();
    expect(within(dialog).getByText(/Ya hay una subida en curso hacia este destino/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Nombre o ruta no válidos/)).toBeInTheDocument();
    // La que ocupa el destino se sigue o se cancela allí (ADR 0027 §108).
    expect(within(dialog).getByRole("link", { name: "Transferencias" })).toHaveAttribute(
      "href",
      "/transferencias",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Continuar" }));
    await waitFor(() => expect(tus.instances).toHaveLength(1));
    expect(tus.instances[0]?.options.metadata.path).toBe("Documentos/ok.pdf");
  });

  test("error del plan: aviso y no se sube nada", async () => {
    setup({
      "POST /shares/s1/upload-plan": apiError(403, "SHARE_READ_ONLY", "Solo lectura."),
    });
    await pickFiles([makeFile("a.pdf")]);
    expect(
      await screen.findByText("Esta carpeta compartida es de solo lectura: no se puede subir."),
    ).toBeInTheDocument();
    expect(tus.instances).toHaveLength(0);
  });

  test("como mucho 3 subidas simultáneas; al terminar una empieza la siguiente", async () => {
    setup({ "POST /shares/s1/upload-plan": plan({}), "GET /uploads/up1": info() });
    await pickFiles(["1", "2", "3", "4", "5"].map((n) => makeFile(`${n}.pdf`)));
    await waitFor(() => expect(tus.instances).toHaveLength(MAX_CONCURRENT_UPLOADS));
    expect(panel().getAllByText("En cola")).toHaveLength(2);
    create(tus.instances[0]!, "up1");
    succeed(tus.instances[0]!);
    await waitFor(() => expect(tus.instances).toHaveLength(4));
    expect(tus.instances[3]?.options.metadata.path).toBe("Documentos/4.pdf");
  });
});

describe("Subir › conflicto al publicar", () => {
  async function toConflict(routes: Routes) {
    const mock = setup({
      "POST /shares/s1/upload-plan": plan({}),
      "GET /uploads/up1": info({ state: "conflict", final_path: null, conflict: "exists" }),
      ...routes,
    });
    await pickFiles([makeFile("nuevo.pdf")]);
    const upload = await startedUpload();
    create(upload, "up1");
    succeed(upload);
    expect(
      await panel().findByText("Conflicto pendiente: Ya existe un archivo con ese nombre"),
    ).toBeInTheDocument();
    return mock;
  }

  test("«Guardar los dos» llama a finish y muestra el nombre final", async () => {
    const { calls } = await toConflict({
      "POST /uploads/up1/finish": info({ final_path: "Documentos/nuevo (1).pdf", policy: "rename" }),
    });
    fireEvent.click(panel().getByRole("button", { name: "Guardar los dos nuevo.pdf" }));
    expect(
      await panel().findByText("Completada · subida como «nuevo (1).pdf»"),
    ).toBeInTheDocument();
    const finish = calls.find((call) => call.path === "/uploads/up1/finish");
    expect(finish?.body).toEqual({ policy: "rename" });
    expect(finish?.headers["X-CSRF-Token"]).toBe("csrf-luis");
  });

  test("Reemplazar que sigue en conflicto (409) vuelve a pedir decisión", async () => {
    await toConflict({
      "POST /uploads/up1/finish": apiError(409, "CONFLICT", "Sigue."),
    });
    fireEvent.click(panel().getByRole("button", { name: "Reemplazar nuevo.pdf" }));
    expect(await panel().findByText("El conflicto sigue sin resolverse")).toBeInTheDocument();
    expect(panel().getByRole("button", { name: "Guardar los dos nuevo.pdf" })).toBeInTheDocument();
  });

  test("la huella se conserva hasta completar: se puede decidir tras cerrar la pestaña", async () => {
    store(storedKey("nuevo.pdf"), "up1");
    await toConflict({ "POST /uploads/up1/finish": info({ policy: "replace" }) });
    expect(tus.instances[0]?.options.removeFingerprintOnSuccess).toBe(false);
    expect(localStorage.getItem(storedKey("nuevo.pdf"))).not.toBeNull();
    fireEvent.click(panel().getByRole("button", { name: "Reemplazar nuevo.pdf" }));
    expect(await panel().findByText("Completada")).toBeInTheDocument();
    expect(localStorage.getItem(storedKey("nuevo.pdf"))).toBeNull();
  });

  test("reanudada con la decisión ya tomada, publica sin volver a preguntar", async () => {
    const { calls } = setup({
      "POST /shares/s1/upload-plan": plan({ "Documentos/nuevo.pdf": "exists" }),
      "GET /uploads/up1": info({ state: "conflict", final_path: null, conflict: "exists" }),
      "POST /uploads/up1/finish": info({ policy: "replace" }),
    });
    await pickFiles([makeFile("nuevo.pdf")]);
    const dialog = await screen.findByRole("dialog", { name: "Ya existe «nuevo.pdf»" });
    fireEvent.click(within(dialog).getByRole("button", { name: /^Reemplazar el que está/ }));
    const upload = await startedUpload();
    create(upload, "up1");
    succeed(upload);
    expect(await panel().findByText("Completada")).toBeInTheDocument();
    expect(calls.find((call) => call.path === "/uploads/up1/finish")?.body).toEqual({ policy: "replace" });
  });

  test("Cancelar pregunta y borra la subida en el servidor con tus", async () => {
    const { calls } = await toConflict({ "DELETE /uploads/up1": { status: 204 } });
    fireEvent.click(panel().getByRole("button", { name: "Cancelar nuevo.pdf" }));
    const dialog = screen.getByRole("dialog", { name: "Cancelar subida" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar subida" }));
    await waitFor(() =>
      expect(calls.find((call) => call.method === "DELETE")?.path).toBe("/uploads/up1"),
    );
    const del = calls.find((call) => call.method === "DELETE");
    expect(del?.headers).toMatchObject({ "Tus-Resumable": "1.0.0", "X-CSRF-Token": "csrf-luis" });
    expect(screen.queryByRole("region", { name: "Subidas" })).not.toBeInTheDocument();
  });
});

describe("Subir › panel", () => {
  test.each([
    [507, "INSUFFICIENT_STORAGE", "Error: Disco lleno"],
    [403, "SHARE_READ_ONLY", "Error: Solo lectura"],
    [403, "FORBIDDEN", "Error: Sin permiso"],
    [null, undefined, "Error: Sin conexión con el servidor"],
  ])("error %s %s → «%s» y Reintentar reanuda la misma subida", async (status, code, text) => {
    setup({ "POST /shares/s1/upload-plan": plan({}) });
    await pickFiles([makeFile("nuevo.pdf")]);
    const upload = await startedUpload();
    create(upload, "up1");
    fail(upload, status, code);
    expect(await panel().findByText(text)).toBeInTheDocument();
    fireEvent.click(panel().getByRole("button", { name: "Reintentar nuevo.pdf" }));
    await waitFor(() => expect(upload.starts).toBe(2));
    expect(tus.instances).toHaveLength(1);
    expect(panel().queryByText(text)).not.toBeInTheDocument();
  });

  test("pausa (abort sin borrar) y reanudación (start)", async () => {
    setup({ "POST /shares/s1/upload-plan": plan({}) });
    await pickFiles([makeFile("nuevo.pdf")]);
    const upload = await startedUpload();
    fireEvent.click(panel().getByRole("button", { name: "Pausar nuevo.pdf" }));
    expect(upload.aborts).toEqual([false]);
    expect(panel().getByText("En pausa · 0 %")).toBeInTheDocument();
    fireEvent.click(panel().getByRole("button", { name: "Reanudar nuevo.pdf" }));
    await waitFor(() => expect(upload.starts).toBe(2));
  });

  test("pausar una no la cambia de sitio: el mismo botón la reanuda", async () => {
    setup({ "POST /shares/s1/upload-plan": plan({}) });
    await pickFiles(["a.pdf", "b.pdf", "c.pdf", "d.pdf"].map((name) => makeFile(name)));
    await waitFor(() => expect(tus.instances).toHaveLength(3));
    const names = () =>
      panel()
        .getAllByRole("button", { name: /^(Pausar|Reanudar) / })
        .map((button) => button.getAttribute("aria-label"));
    expect(names().map((name) => name?.split(" ")[1])).toEqual(["a.pdf", "b.pdf", "c.pdf", "d.pdf"]);
    fireEvent.click(panel().getByRole("button", { name: "Pausar a.pdf" }));
    expect(names()[0]).toBe("Reanudar a.pdf");
  });

  test("cancelar con una parte ya subida pregunta antes; Volver la deja seguir", async () => {
    const { calls } = setup({
      "POST /shares/s1/upload-plan": plan({}),
      "DELETE /uploads/up1": { status: 204 },
    });
    await pickFiles([makeFile("nuevo.pdf")]);
    const upload = await startedUpload();
    create(upload, "up1");
    act(() => upload.options.onProgress(2, 5));
    const cancel = panel().getByRole("button", { name: "Cancelar nuevo.pdf" });
    cancel.focus();
    fireEvent.click(cancel);
    const dialog = screen.getByRole("dialog", { name: "Cancelar subida" });
    expect(dialog).toHaveTextContent(
      "Se eliminará del servidor lo que ya se ha subido de «nuevo.pdf» (2 B de 5 B). El archivo de tu dispositivo no se toca.",
    );
    const back = within(dialog).getByRole("button", { name: "Volver" });
    expect(back).toHaveFocus();
    fireEvent.click(back);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(cancel).toHaveFocus();
    expect(upload.aborts).toEqual([]);

    fireEvent.click(cancel);
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Cancelar subida" }),
    );
    expect(upload.aborts).toEqual([false]);
    await waitFor(() => expect(calls.some((call) => call.method === "DELETE")).toBe(true));
  });

  test("si termina con la pregunta abierta, la pregunta se cierra", async () => {
    setup({ "POST /shares/s1/upload-plan": plan({}) });
    await pickFiles([makeFile("nuevo.pdf")]);
    const upload = await startedUpload();
    create(upload, "up1");
    act(() => upload.options.onProgress(2, 5));
    fireEvent.click(panel().getByRole("button", { name: "Cancelar nuevo.pdf" }));
    expect(screen.getByRole("dialog", { name: "Cancelar subida" })).toBeInTheDocument();
    succeed(upload);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  test("cancelar sin nada subido aún no pregunta: aborta y borra en el servidor", async () => {
    const { calls } = setup({
      "POST /shares/s1/upload-plan": plan({}),
      "DELETE /uploads/up1": { status: 204 },
    });
    await pickFiles([makeFile("nuevo.pdf")]);
    const upload = await startedUpload();
    create(upload, "up1");
    fireEvent.click(panel().getByRole("button", { name: "Cancelar nuevo.pdf" }));
    expect(upload.aborts).toEqual([false]);
    await waitFor(() => expect(calls.some((call) => call.method === "DELETE")).toBe(true));
  });

  const HIDE = "Ocultar el panel de subidas";
  const SHOW = "Mostrar el panel de subidas";
  const CLOSE = "Cerrar el panel de subidas";
  const croc = () => panel().getByRole("button", { name: SHOW }).querySelector("svg");

  test("ocultar deja el cocodrilo con el progreso; al pulsarlo vuelve el panel, sin perder el foco", async () => {
    setup({ "POST /shares/s1/upload-plan": plan({}) });
    await pickFiles([makeFile("nuevo.pdf")]);
    const upload = await startedUpload();
    act(() => upload.options.onProgress(2, 5));
    const hide = panel().getByRole("button", { name: HIDE });
    expect(hide).toHaveAttribute("aria-expanded", "true");
    hide.focus();
    fireEvent.click(hide);
    expect(panel().queryByText("nuevo.pdf")).not.toBeInTheDocument();
    const show = panel().getByRole("button", { name: SHOW });
    expect(show).toHaveFocus();
    expect(show).toHaveAttribute("title", "0 de 1 completadas · 40 %");
    expect(croc()).toHaveAttribute("data-state", "moving");
    expect(
      panel().getByRole("progressbar", { name: "Progreso total de las subidas" }),
    ).toHaveAttribute("aria-valuenow", "40");
    expect(upload.aborts).toEqual([]);

    fireEvent.click(show);
    expect(panel().getByRole("button", { name: HIDE })).toHaveFocus();
    fireEvent.click(panel().getByRole("button", { name: "Pausar nuevo.pdf" }));
    fireEvent.click(panel().getByRole("button", { name: HIDE }));
    expect(croc()).toHaveAttribute("data-state", "still");
  });

  test("oculto, si una subida falla el panel se abre solo", async () => {
    setup({ "POST /shares/s1/upload-plan": plan({}) });
    await pickFiles([makeFile("nuevo.pdf")]);
    const upload = await startedUpload();
    fireEvent.click(panel().getByRole("button", { name: HIDE }));
    fail(upload, 507, "INSUFFICIENT_STORAGE");
    expect(await panel().findByText("Error: Disco lleno")).toBeInTheDocument();
    // Sin nada en curso no hay cocodrilo que dejar.
    expect(panel().queryByRole("button", { name: HIDE })).not.toBeInTheDocument();
  });

  test("oculto, al terminar enseña un ✓ unos segundos y se va", async () => {
    setup({ "POST /shares/s1/upload-plan": plan({}), "GET /uploads/up1": info() });
    await pickFiles([makeFile("nuevo.pdf")]);
    const upload = await startedUpload();
    create(upload, "up1");
    fireEvent.click(panel().getByRole("button", { name: HIDE }));
    panel().getByRole("button", { name: SHOW }).focus();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      succeed(upload);
      await act(() => vi.advanceTimersByTimeAsync(100));
      await act(() => vi.advanceTimersByTimeAsync(3000));
      expect(croc()).toHaveAttribute("data-state", "done");
      expect(panel().getByText("Subidas: 1 de 1 completadas.")).toBeInTheDocument();
      await act(() => vi.advanceTimersByTimeAsync(2000));
    } finally {
      vi.useRealTimers();
    }
    expect(screen.queryByRole("region", { name: "Subidas" })).not.toBeInTheDocument();
    expect(document.getElementById("contenido")).toHaveFocus();
  });

  test("cerrar no cancela nada ni deja el cocodrilo; vuelve al añadir archivos o si una subida falla", async () => {
    const { calls } = setup({
      "POST /shares/s1/upload-plan": plan({}),
      "GET /uploads/up1": info(),
      "GET /me/upload-history": { body: { entries: [], next_cursor: null } },
    });
    await pickFiles([makeFile("nuevo.pdf")]);
    const upload = await startedUpload();
    create(upload, "up1");
    const close = () => fireEvent.click(panel().getByRole("button", { name: CLOSE }));
    const shown = () => screen.queryByRole("region", { name: "Subidas" }) !== null;
    close();
    expect(shown()).toBe(false);
    expect(document.getElementById("contenido")).toHaveFocus();
    expect(upload.aborts).toEqual([]);
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);
    // El contador del menú sigue diciendo que hay una en curso.
    const nav = screen.getByRole("navigation", { name: "Principal" });
    expect(within(nav).getByRole("link", { name: /Transferencias.*1 activa/ })).toBeInTheDocument();

    fail(upload, 507, "INSUFFICIENT_STORAGE");
    expect(await panel().findByText("Error: Disco lleno")).toBeInTheDocument();
    fireEvent.click(panel().getByRole("button", { name: "Reintentar nuevo.pdf" }));
    await waitFor(() => expect(upload.starts).toBe(2));
    close();
    succeed(upload);
    await waitFor(() =>
      expect(within(nav).getByRole("link", { name: "Transferencias" })).toBeInTheDocument(),
    );
    expect(shown()).toBe(false);

    await pickFiles([makeFile("otro.pdf")]);
    expect(await screen.findByRole("region", { name: "Subidas" })).toHaveTextContent("otro.pdf");
  });

  test("cerrar sin nada en curso quita las completadas", async () => {
    setup({ "POST /shares/s1/upload-plan": plan({}), "GET /uploads/up1": info() });
    await pickFiles([makeFile("nuevo.pdf")]);
    const upload = await startedUpload();
    create(upload, "up1");
    succeed(upload);
    await panel().findByText("Completada");
    fireEvent.click(panel().getByRole("button", { name: CLOSE }));
    await pickFiles([makeFile("otro.pdf")]);
    expect(await screen.findByRole("region", { name: "Subidas" })).toHaveTextContent("otro.pdf");
    expect(panel().queryByText("nuevo.pdf")).not.toBeInTheDocument();
  });

  test("en «Transferencias» no se duplica: la página lista lo pendiente y, al terminar, el historial", async () => {
    let finished = false;
    setup({
      "POST /shares/s1/upload-plan": plan({}),
      "GET /uploads/up1": () => {
        finished = true;
        return info();
      },
      "GET /me/uploads": { body: { uploads: [] } },
      "GET /me/upload-history": () => ({
        body: {
          entries: finished
            ? [
                {
                  id: "up1",
                  share_id: "s1",
                  path: "Documentos/nuevo.pdf",
                  length: 5,
                  result: "completed",
                  finished_at: "2026-12-23T10:00:00Z",
                },
              ]
            : [],
          next_cursor: null,
        },
      }),
    });
    await pickFiles([makeFile("nuevo.pdf")]);
    const upload = await startedUpload();
    create(upload, "up1");
    fireEvent.click(screen.getByRole("link", { name: /Transferencias/ }));
    const current = within(await screen.findByRole("list", { name: "Subidas en curso" }));
    expect(current.getByText("nuevo.pdf")).toBeInTheDocument();
    expect(current.getByRole("button", { name: "Pausar nuevo.pdf" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Subidas" })).not.toBeInTheDocument();
    expect(await screen.findByText("Todavía no hay subidas en el historial")).toBeInTheDocument();

    succeed(upload);
    const past = within(await screen.findByRole("list", { name: "Historial de subidas" }));
    expect(past.getByText("nuevo.pdf")).toBeInTheDocument();
    expect(past.getByText("Completada")).toBeInTheDocument();
    expect(screen.getByText("No hay subidas en curso.")).toBeInTheDocument();
  });

  test("estados diferenciados: reintento automático (aviso), fallo con «Reintentar» visible y completado", async () => {
    setup({ "POST /shares/s1/upload-plan": plan({}), "GET /uploads/up1": info() });
    await pickFiles([makeFile("nuevo.pdf")]);
    const upload = await startedUpload();
    create(upload, "up1");
    const shouldRetry = upload.options.onShouldRetry as unknown as (
      error: unknown,
      attempt: number,
    ) => boolean;

    // tus reintenta solo: la fila lo dice (tono aviso) y sigue sin botón «Reintentar».
    act(() => {
      expect(shouldRetry({ originalRequest: { getMethod: () => "PATCH" } }, 1)).toBe(true);
    });
    const retrying = panel().getByText("Sin conexión · reintentando… (intento 2)");
    expect(retrying).toHaveClass("text-warning");
    expect(panel().getByRole("progressbar", { name: "Progreso de nuevo.pdf" }).firstElementChild).toHaveClass(
      "bg-warning",
    );
    expect(panel().queryByRole("button", { name: "Reintentar nuevo.pdf" })).not.toBeInTheDocument();
    act(() => {
      shouldRetry(
        {
          originalRequest: { getMethod: () => "PATCH" },
          originalResponse: { getStatus: () => 503, getBody: () => "" },
        },
        2,
      );
    });
    expect(panel().getByText("Fallo temporal del servidor · reintentando… (intento 3)")).toBeInTheDocument();

    // Vuelve el progreso: se acabó el aviso.
    act(() => upload.options.onProgress(2, 5));
    expect(panel().queryByText(/reintentando/)).not.toBeInTheDocument();
    expect(panel().getByText(/^2 B de 5 B/)).toHaveClass("text-muted");

    // Agotados los reintentos: error con motivo (peligro), sin barra y con «Reintentar» a la vista.
    fail(upload, 507, "INSUFFICIENT_STORAGE");
    expect(await panel().findByText("Error: Disco lleno")).toHaveClass("text-danger");
    expect(panel().queryByRole("progressbar")).not.toBeInTheDocument();
    const retry = panel().getByRole("button", { name: "Reintentar nuevo.pdf" });
    expect(retry).toHaveTextContent("Reintentar");

    fireEvent.click(retry);
    await waitFor(() => expect(upload.starts).toBe(2));
    succeed(upload);
    expect(await panel().findByText("Completada")).toHaveClass("text-accent");
  });

  test("un reintento que no procede (4xx) no cambia la fila", async () => {
    setup({ "POST /shares/s1/upload-plan": plan({}) });
    await pickFiles([makeFile("nuevo.pdf")]);
    const upload = await startedUpload();
    act(() => {
      upload.options.onShouldRetry({
        originalRequest: { getMethod: () => "PATCH" },
        originalResponse: { getStatus: () => 403, getBody: () => "" },
      });
    });
    expect(panel().queryByText(/reintentando/)).not.toBeInTheDocument();
  });

  test("aviso al cerrar la pestaña mientras hay subidas activas; sigue al navegar", async () => {
    setup({ "POST /shares/s1/upload-plan": plan({}), "GET /uploads/up1": info() });
    const unload = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    await dataRows();
    expect(unload()).toBe(false);
    await pickFiles([makeFile("nuevo.pdf")]);
    const upload = await startedUpload();
    expect(unload()).toBe(true);

    // Navegar a Inicio no interrumpe la subida: el panel sigue y la instancia es la misma.
    const nav = screen.getByRole("navigation", { name: "Principal" });
    fireEvent.click(within(nav).getByRole("link", { name: "Inicio" }));
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/));
    expect(panel().getByText("nuevo.pdf")).toBeInTheDocument();
    expect(upload.aborts).toEqual([]);

    create(upload, "up1");
    succeed(upload);
    expect(await panel().findByText("Completada")).toBeInTheDocument();
    // El aviso se retira en un efecto, un instante después de pintarse el texto.
    await waitFor(() => expect(unload()).toBe(false));
  });
});

describe("Subir › robustez", () => {
  test.each([
    ["sigue a medias", "receiving", "http://localhost:3000/api/v1/uploads/up1"],
    ["ya se terminó en otro navegador", "completed", undefined],
  ] as const)("la subida recordada %s", async (_case, state, uploadUrl) => {
    store(storedKey("nuevo.pdf"), "up1");
    tus.previous.push({
      uploadUrl: "http://localhost:3000/api/v1/uploads/up1",
      metadata: { share_id: "s1", path: "Documentos/nuevo.pdf" },
    });
    setup({
      "POST /shares/s1/upload-plan": plan({}),
      "GET /uploads/up1": info({ state, offset: state === "completed" ? 5 : 2 }),
    });
    await pickFiles([makeFile("nuevo.pdf")]);
    const upload = await startedUpload();
    // Terminada, seguirla diría «Completada» sin guardar el archivo: se empieza otra.
    expect(upload.options.uploadUrl).toBe(uploadUrl);
    expect(localStorage.getItem(storedKey("nuevo.pdf")) === null).toBe(state === "completed");
  });

  test("transferida pero sin publicar (receiving completa) → finish, sin bucle de errores", async () => {
    const { calls } = setup({
      "POST /shares/s1/upload-plan": plan({}),
      "GET /uploads/up1": info({ state: "receiving", final_path: null }),
      "POST /uploads/up1/finish": info(),
    });
    await pickFiles([makeFile("nuevo.pdf")]);
    const upload = await startedUpload();
    create(upload, "up1");
    succeed(upload);
    expect(await panel().findByText("Completada")).toBeInTheDocument();
    expect(calls.find((call) => call.path === "/uploads/up1/finish")?.body).toEqual({ policy: "fail" });
  });

  test("receiving incompleta tras onSuccess sigue siendo un error reintentable", async () => {
    const { calls } = setup({
      "POST /shares/s1/upload-plan": plan({}),
      "GET /uploads/up1": info({ state: "receiving", offset: 2, final_path: null }),
    });
    await pickFiles([makeFile("nuevo.pdf")]);
    const upload = await startedUpload();
    create(upload, "up1");
    succeed(upload);
    expect(
      await panel().findByText("Error: La transferencia no terminó; reinténtalo"),
    ).toBeInTheDocument();
    expect(calls.some((call) => call.path === "/uploads/up1/finish")).toBe(false);
  });

  test("tras perder la sesión, Reintentar reanuda con la URL anterior", async () => {
    setup({ "POST /shares/s1/upload-plan": plan({}) });
    await pickFiles([makeFile("nuevo.pdf")]);
    const upload = await startedUpload();
    create(upload, "up1");
    // HEAD 401: tus-js-client olvida la URL e intenta crear otra subida (POST 401).
    upload.url = null;
    fail(upload, 401, "UNAUTHENTICATED");
    expect(await panel().findByText("Error: La sesión ha caducado")).toBeInTheDocument();
    fireEvent.click(panel().getByRole("button", { name: "Reintentar nuevo.pdf" }));
    await waitFor(() => expect(upload.starts).toBe(2));
    // Sin `url`, tus-js-client reanuda `uploadUrl` en vez de crear otra subida.
    expect(upload.options.uploadUrl).toBe("http://localhost:3000/api/v1/uploads/up1");
  });

  test("reintenta solo lo transitorio y durante más que el plazo sin datos del servidor", async () => {
    setup({ "POST /shares/s1/upload-plan": plan({}) });
    await pickFiles([makeFile("nuevo.pdf")]);
    const upload = await startedUpload();
    const retries = (status: number, method = "PATCH") =>
      upload.options.onShouldRetry({
        originalRequest: { getMethod: () => method },
        originalResponse: { getStatus: () => status, getBody: () => "" },
      });
    expect([408, 423, 409, 500, 503].map((status) => retries(status))).toEqual([true, true, true, true, true]);
    expect(retries(423, "HEAD")).toBe(true);
    expect(retries(409, "POST")).toBe(false);
    expect([400, 401, 403, 404, 507].map((status) => retries(status))).toEqual([false, false, false, false, false]);
    expect(upload.options.retryDelays).toEqual(RETRY_DELAYS);
    expect(RETRY_DELAYS.reduce((sum, delay) => sum + delay, 0)).toBeGreaterThan(20000);
  });

  test("un fallo de HEAD no pierde la subida: solo se empieza otra si ya no existe", async () => {
    setup({ "POST /shares/s1/upload-plan": plan({}) });
    await pickFiles([makeFile("nuevo.pdf")]);
    const upload = await startedUpload();
    create(upload, "up1");
    const respond = (method: string, status: number) =>
      upload.options.onAfterResponse({ getMethod: () => method }, { getStatus: () => status });
    const url = "http://localhost:3000/api/v1/uploads/up1";

    // 502 del proxy en HEAD: tus-js-client prueba con un POST, que choca con la propia subida.
    respond("HEAD", 502);
    respond("POST", 409);
    respond("PATCH", 404);
    expect(upload.options.uploadUrl).toBe(url);
    const conflict = {
      originalRequest: { getMethod: () => "POST" },
      originalResponse: { getStatus: () => 409, getBody: () => "" },
    };
    act(() => {
      expect(upload.options.onShouldRetry(conflict)).toBe(true);
    });

    respond("HEAD", 404);
    expect(upload.options.uploadUrl).toBeNull();
    // Ahora el 409 es de otra subida: no se reintenta.
    expect(upload.options.onShouldRetry(conflict)).toBe(false);
  });

  test("cerrar sesión cancela antes en el servidor lo que no terminó", async () => {
    const { calls } = setup({
      "POST /shares/s1/upload-plan": plan({}),
      "DELETE /uploads/up1": { status: 204 },
      // De una pestaña ya cerrada; que falle no impide salir.
      "DELETE /uploads/up2": apiError(404, "NOT_FOUND", "No existe."),
      "POST /auth/logout": { status: 204 },
    });
    store(storedKey("otro.pdf"), "up2");
    await pickFiles([makeFile("nuevo.pdf")]);
    const upload = await startedUpload();
    create(upload, "up1");
    fireEvent.click(screen.getByRole("button", { name: /^Usuario: / }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Cerrar sesión" }));
    // Antes pregunta (ADR 0027 §144): seguir aquí no toca la subida.
    const dialog = screen.getByRole("dialog", { name: "¿Cerrar sesión?" });
    expect(dialog).toHaveTextContent(
      "Hay subidas sin terminar. Se cancelarán y se perderá lo ya subido. Los archivos de tu dispositivo no se tocan.",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Seguir aquí" }));
    expect(dialog).not.toBeInTheDocument();
    expect(upload.aborts).toEqual([]);
    expect(calls.some((call) => call.path === "/auth/logout")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: /^Usuario: / }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Cerrar sesión" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancelar subidas y salir" }));
    await waitFor(() => expect(calls.some((call) => call.path === "/auth/logout")).toBe(true));
    expect(upload.aborts).toContain(false);
    const order = calls.filter((call) => call.method === "DELETE" || call.path === "/auth/logout");
    expect(order.map((call) => call.path)).toEqual(["/uploads/up1", "/uploads/up2", "/auth/logout"]);
  });

  test("cerrar sesión olvida las huellas de reanudación de este navegador", async () => {
    setup({ "POST /auth/logout": { status: 204 } });
    localStorage.setItem("tus::discodrilo::s1::a.pdf::5::1::abc", "{}");
    localStorage.setItem("otra-clave", "x");
    await dataRows();
    fireEvent.click(screen.getByRole("button", { name: /^Usuario: / }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Cerrar sesión" }));
    await waitFor(() =>
      expect(localStorage.getItem("tus::discodrilo::s1::a.pdf::5::1::abc")).toBeNull(),
    );
    expect(localStorage.getItem("otra-clave")).toBe("x");
  });
});
