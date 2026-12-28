import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { UnfinishedUpload, UploadInfo } from "@/types/api";
import { SHARES } from "../../../tests/explorer";
import { apiError, mockApi, renderApp, userMe } from "../../../tests/utils";

interface FakeUpload {
  file: File;
  options: { uploadUrl?: string | null; metadata: Record<string, string>; onSuccess: () => void };
  url: string | null;
  starts: number;
}

// tus-js-client simulado: cada instancia se guarda para dirigir sus callbacks.
const tus = vi.hoisted(() => ({ instances: [] as FakeUpload[] }));

vi.mock("tus-js-client", () => ({
  Upload: class {
    file: File;
    options: FakeUpload["options"];
    url: string | null = null;
    starts = 0;
    constructor(file: File, options: FakeUpload["options"]) {
      this.file = file;
      this.options = options;
      tus.instances.push(this);
    }
    start() {
      this.starts += 1;
      this.url = this.options.uploadUrl ?? null;
    }
    abort() {
      return Promise.resolve();
    }
    findPreviousUploads() {
      return Promise.resolve([]);
    }
    resumeFromPreviousUpload() {}
  },
}));

beforeEach(() => {
  tus.instances.length = 0;
  localStorage.clear();
});

function unfinished(extra: Partial<UnfinishedUpload> = {}): UnfinishedUpload {
  return {
    id: "up1",
    share_id: "s1",
    path: "Videos/boda.mp4",
    length: 5,
    offset: 2,
    state: "receiving",
    policy: "rename",
    final_path: null,
    conflict: null,
    active: false,
    expires_at: "2026-12-28T10:00:00Z",
    ...extra,
  };
}

const PUBLISHED = {
  body: {
    id: "up1",
    share_id: "s1",
    path: "Videos/boda.mp4",
    length: 5,
    offset: 5,
    state: "completed",
    policy: "rename",
    final_path: "Videos/boda.mp4",
    conflict: null,
  } satisfies UploadInfo,
};

type Routes = Parameters<typeof mockApi>[0];

function setup(uploads: UnfinishedUpload[], routes: Routes = {}) {
  const server = { uploads };
  const mock = mockApi({
    "GET /me": { body: userMe },
    "GET /shares": { body: SHARES },
    "GET /me/uploads": () => ({ body: { uploads: server.uploads } }),
    "GET /me/upload-history": { body: { entries: [], next_cursor: null } },
    ...routes,
  });
  renderApp("/transferencias");
  return { ...mock, server };
}

const FILE = { name: "boda.mp4", content: "hola!", lastModified: 1 };

function choose(extra: Partial<typeof FILE> = {}) {
  const { name, content, lastModified } = { ...FILE, ...extra };
  fireEvent.click(screen.getByRole("button", { name: "Elegir el archivo para seguir boda.mp4" }));
  fireEvent.change(screen.getByTestId("archivo-a-medias"), {
    target: { files: [new File([content], name, { lastModified })] },
  });
}

/** Lo que recuerda el navegador donde se empezó la subida. */
function remember(id: string, lastModified: number) {
  localStorage.setItem(
    `tus::discodrilo::s1::Videos/boda.mp4::5::${lastModified}::abc`,
    JSON.stringify({ uploadUrl: `http://localhost:3000/api/v1/uploads/${id}` }),
  );
}

const halfway = () => screen.findByRole("list", { name: "Subidas a medias" });

describe("Transferencias › A medias", () => {
  test("nombre, carpeta, progreso y hasta cuándo se guarda; «En curso» sigue vacío", async () => {
    setup([unfinished()]);
    const row = within(await halfway());
    expect(screen.getByRole("heading", { name: "A medias", level: 2 })).toBeInTheDocument();
    expect(row.getByText("boda.mp4")).toBeInTheDocument();
    expect(await row.findByRole("link", { name: /\/Videos$/ })).toHaveAttribute(
      "href",
      "/s/s1/Videos",
    );
    expect(row.getByText(/2 B de 5 B · Se guarda hasta el 28 dic 2026/)).toBeInTheDocument();
    expect(row.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "40");
    expect(screen.getByText("No hay subidas en curso.")).toBeInTheDocument();
  });

  test("sin ninguna no aparece el apartado", async () => {
    setup([]);
    await screen.findByText("Todavía no hay subidas en el historial");
    expect(screen.queryByRole("heading", { name: "A medias" })).not.toBeInTheDocument();
  });

  test("elegir el archivo sigue la misma subida, que pasa a «En curso» y se completa", async () => {
    const { server } = setup([unfinished()], { "GET /uploads/up1": PUBLISHED });
    await halfway();
    choose();
    await waitFor(() => expect(tus.instances[0]?.starts).toBe(1));
    const upload = tus.instances[0]!;
    expect(upload.options.uploadUrl).toBe("http://localhost:3000/api/v1/uploads/up1");
    expect(upload.options.metadata).toMatchObject({ path: "Videos/boda.mp4", policy: "rename" });
    expect(screen.queryByRole("list", { name: "Subidas a medias" })).not.toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Subidas en curso" })).toHaveTextContent("boda.mp4");

    server.uploads = [];
    act(() => upload.options.onSuccess());
    expect(await screen.findByText("No hay subidas en curso.")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Subidas a medias" })).not.toBeInTheDocument();
  });

  test("con otro tamaño lo dice y no sube nada", async () => {
    setup([unfinished()]);
    await halfway();
    choose({ content: "hola" });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "No es el mismo archivo: «boda.mp4» ocupa 4 B y el que empezaste a subir, 5 B.",
    );
    expect(tus.instances).toHaveLength(0);
  });

  test("tamaños que se leen igual se dan en bytes", async () => {
    setup([unfinished({ length: 2049 })]);
    await halfway();
    choose({ content: "x".repeat(2048) });
    expect(await screen.findByRole("alert")).toHaveTextContent(/2048 bytes .*2049 bytes/);
  });

  test.each([
    ["otro nombre", { name: "otro.mp4" }, "se llama de otra forma"],
    ["otra fecha que la recordada", { lastModified: 9 }, "se ha modificado"],
  ])("%s: pregunta antes de seguir", async (_case, extra, reason) => {
    remember("up1", 1);
    setup([unfinished()]);
    await halfway();
    choose(extra);
    const dialog = screen.getByRole("dialog", { name: "¿Es el mismo archivo?" });
    expect(dialog).toHaveTextContent(reason);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect(tus.instances).toHaveLength(0);

    choose(extra);
    fireEvent.click(screen.getByRole("button", { name: "Sí, seguir" }));
    await waitFor(() => expect(tus.instances[0]?.starts).toBe(1));
  });

  test("el mismo archivo, con la fecha recordada, no pregunta", async () => {
    remember("up1", 1);
    setup([unfinished()]);
    await halfway();
    choose();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(tus.instances[0]?.starts).toBe(1));
  });

  test("un conflicto se decide sin elegir el archivo", async () => {
    const { calls } = setup([unfinished({ offset: 5, state: "conflict", conflict: "exists" })], {
      "POST /uploads/up1/finish": PUBLISHED,
    });
    const row = within(await halfway());
    expect(row.getByText(/Ya existe un archivo con ese nombre/)).toBeInTheDocument();
    expect(row.queryByRole("button", { name: /Elegir el archivo/ })).not.toBeInTheDocument();
    fireEvent.click(row.getByRole("button", { name: "Reemplazar boda.mp4" }));
    await waitFor(() =>
      expect(calls.find((call) => call.path === "/uploads/up1/finish")?.body).toEqual({
        policy: "replace",
      }),
    );
    expect(tus.instances).toHaveLength(0);
  });

  test("subida entera pero sin guardar: «Terminar» la publica con su política", async () => {
    const { calls } = setup([unfinished({ offset: 5 })], { "POST /uploads/up1/finish": PUBLISHED });
    fireEvent.click(await screen.findByRole("button", { name: "Terminar boda.mp4" }));
    await waitFor(() =>
      expect(calls.find((call) => call.path === "/uploads/up1/finish")?.body).toEqual({
        policy: "rename",
      }),
    );
  });

  test("Cancelar pide confirmación, la borra del servidor y la olvida", async () => {
    remember("up1", 1);
    const { calls, server } = setup([unfinished()], {
      "DELETE /uploads/up1": () => {
        server.uploads = [];
        return { status: 204 };
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Cancelar boda.mp4" }));
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Cancelar subida" }));
    expect(await screen.findByText("Subida cancelada.")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Subidas a medias" })).not.toBeInTheDocument();
    expect(localStorage).toHaveLength(0);
  });

  test("si no se puede cancelar lo dice y vuelve a la lista; si ya no existía, vale", async () => {
    let reply = apiError(423, "UPLOAD_LOCKED", "Ocupada.");
    const { server } = setup([unfinished()], { "DELETE /uploads/up1": () => reply });
    fireEvent.click(await screen.findByRole("button", { name: "Cancelar boda.mp4" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancelar subida" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "El servidor aún procesa esta subida",
    );
    expect(await halfway()).toBeInTheDocument();

    reply = apiError(404, "NOT_FOUND", "No existe.");
    server.uploads = [];
    fireEvent.click(screen.getByRole("button", { name: "Cancelar subida" }));
    expect(await screen.findByText("Subida cancelada.")).toBeInTheDocument();
  });

  test.each([
    ["solo ver", "s2"],
    ["retirada", "retirada"],
  ])("carpeta %s: solo se puede cancelar", async (_case, shareId) => {
    setup([unfinished({ share_id: shareId })]);
    const row = within(await halfway());
    expect(
      await row.findByText("Ya no puedes subir archivos a esta carpeta."),
    ).toBeInTheDocument();
    expect(row.getAllByRole("button")).toHaveLength(1);
    expect(row.getByRole("button", { name: "Cancelar boda.mp4" })).toBeInTheDocument();
  });

  test("si no se puede comprobar lo dice y deja reintentar", async () => {
    let fails = true;
    setup([], {
      "GET /me/uploads": () =>
        fails ? apiError(500, "INTERNAL", "Error interno.") : { body: { uploads: [unfinished()] } },
    });
    const retry = await screen.findByRole("button", { name: "Volver a comprobar" });
    // No se sabe si hay alguna en marcha en otro sitio.
    expect(screen.queryByText("No hay subidas en curso.")).not.toBeInTheDocument();
    fails = false;
    fireEvent.click(retry);
    expect(await halfway()).toBeInTheDocument();
  });
});

test("lo que se sube desde otro sitio sale en «En curso» y, al terminar, pasa al historial", async () => {
  const { calls, server } = setup([unfinished({ active: true })]);
  const list = await screen.findByRole("list", {
    name: "Subidas desde otra pestaña o dispositivo",
  });
  expect(list).toHaveTextContent("Subiéndose ahora desde otra pestaña o dispositivo · 2 B de 5 B");
  expect(screen.queryByText("No hay subidas en curso.")).not.toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "A medias" })).not.toBeInTheDocument();
  const history = () => calls.filter((call) => call.path.startsWith("/me/upload-history")).length;
  const before = history();

  server.uploads = [];
  expect(
    await screen.findByText("No hay subidas en curso.", {}, { timeout: 5000 }),
  ).toBeInTheDocument();
  await waitFor(() => expect(history()).toBeGreaterThan(before));
}, 10_000);
