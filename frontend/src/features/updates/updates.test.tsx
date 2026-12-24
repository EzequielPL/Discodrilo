import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { UpdateStatus } from "@/types/api";
import {
  adminMe,
  apiError,
  mockApi,
  renderApp,
  userMe,
  type MockReply,
} from "../../../tests/utils";
import { updatesKey } from "./queries";

const upToDate: UpdateStatus = {
  current_version: "1.1.1",
  enabled: true,
  checked_at: "2026-12-24T10:00:00Z",
  latest: {
    version: "1.1.1",
    published_at: "2026-12-20T12:00:00Z",
    url: "https://github.com/EzequielPL/Discodrilo/releases/tag/v1.1.1",
  },
  update_available: false,
  installer: { state: "none", last_result: null },
};

const available: UpdateStatus = {
  ...upToDate,
  latest: {
    version: "1.2.0",
    published_at: "2026-12-23T12:00:00Z",
    url: "https://github.com/EzequielPL/Discodrilo/releases/tag/v1.2.0",
  },
  update_available: true,
};

const ready: UpdateStatus = { ...available, installer: { state: "ready", last_result: null } };
const installing: UpdateStatus = {
  ...available,
  installer: { state: "installing", last_result: null },
};

function setup(
  updates: UpdateStatus | MockReply | (UpdateStatus | MockReply)[],
  { route = "/cuenta", me = adminMe, ...routes }: Record<string, unknown> & {
    route?: string;
    me?: typeof adminMe;
  } = {},
) {
  const reply = (item: UpdateStatus | MockReply) =>
    "current_version" in item ? { body: item } : item;
  const api = mockApi({
    "GET /me": { body: me },
    "GET /shares": { body: { shares: [] } },
    "GET /admin/updates": Array.isArray(updates) ? updates.map(reply) : reply(updates),
    ...(routes as Parameters<typeof mockApi>[0]),
  });
  return { ...api, ...renderApp(route) };
}

const bell = async () => {
  const nav = await screen.findByRole("navigation", { name: "Principal" });
  return within(nav).findByRole("button", { name: /^Notificaciones/ });
};
const polite = () => screen.getByTestId("toasts-polite");
const assertive = () => screen.getByTestId("toasts-assertive");

const reload = vi.fn();

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  reload.mockReset();
  vi.stubGlobal("location", { ...window.location, reload });
});

describe("aviso de una versión nueva", () => {
  test("sale una vez por versión, con contador hasta abrir Notificaciones", async () => {
    const { unmount } = setup(available);
    await waitFor(() => expect(polite()).toHaveTextContent("Discodrilo 1.2.0 disponible"));
    expect(await bell()).toHaveAccessibleName("Notificaciones 1 nueva");
    unmount();

    // Al volver ya no sale, pero el contador sigue.
    const again = setup(available);
    await screen.findByRole("button", { name: "Notificaciones 1 nueva" });
    expect(polite()).toBeEmptyDOMElement();
    fireEvent.click(await bell());
    expect(await bell()).toHaveAccessibleName("Notificaciones");
    again.unmount();

    setup(available);
    fireEvent.click(await bell());
    expect(await screen.findByText("Discodrilo 1.2.0 disponible")).toBeInTheDocument();
    expect(await bell()).toHaveAccessibleName("Notificaciones");
  });

  test("otra versión vuelve a avisar", async () => {
    localStorage.setItem("discodrilo:version-avisada", "1.1.9");
    localStorage.setItem("discodrilo:version-vista", "1.1.9");
    setup(available);
    await waitFor(() => expect(polite()).toHaveTextContent("Discodrilo 1.2.0 disponible"));
    expect(await bell()).toHaveAccessibleName("Notificaciones 1 nueva");
  });

  test("«Ver» abre el panel", async () => {
    setup(available);
    fireEvent.click(await screen.findByRole("button", { name: "Ver" }));
    const panel = await screen.findByRole("dialog", { name: "Notificaciones" });
    expect(panel).toHaveTextContent("Tienes la 1.1.1");
  });

  test.each([
    ["al día", upToDate, "No hay notificaciones."],
    [
      "con los avisos desactivados",
      { ...available, enabled: false },
      "Los avisos de versiones nuevas están desactivados en Ajustes.",
    ],
  ])("%s no hay aviso ni contador", async (_, status, text) => {
    setup(status);
    const button = await bell();
    fireEvent.click(button);
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(button).toHaveAccessibleName("Notificaciones");
    expect(polite()).toBeEmptyDOMElement();
  });

  test("un usuario no lo ve ni lo pide", async () => {
    const { calls } = setup(available, { me: userMe });
    const nav = await screen.findByRole("navigation", { name: "Principal" });
    expect(within(nav).queryByRole("button", { name: /Notificaciones/ })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Ajustes" })).toBeNull();
    expect(calls.some((call) => call.path.startsWith("/admin"))).toBe(false);
  });
});

describe("panel de Notificaciones", () => {
  test("Escape lo cierra y devuelve el foco; pulsar fuera también lo cierra", async () => {
    setup(available);
    const button = await bell();
    fireEvent.click(button);
    const panel = await screen.findByRole("dialog", { name: "Notificaciones" });
    expect(panel).toHaveFocus();
    expect(button).toHaveAttribute("aria-expanded", "true");
    fireEvent.keyDown(panel, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(button).toHaveFocus();

    fireEvent.click(button);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(button).toHaveAttribute("aria-expanded", "false");
  });

  test("si no se puede cargar, lo dice y deja reintentar", async () => {
    let broken = true;
    setup(upToDate, {
      "GET /admin/updates": () =>
        broken ? apiError(500, "INTERNAL", "Error interno.") : { body: upToDate },
    });
    fireEvent.click(await bell());
    const panel = await screen.findByRole("dialog", { name: "Notificaciones" });
    const retry = await within(panel).findByRole("button", { name: "Reintentar" });
    broken = false;
    fireEvent.click(retry);
    expect(await within(panel).findByText("No hay notificaciones.")).toBeInTheDocument();
  });

  test("sin el script, enseña las órdenes de esa versión", async () => {
    setup(available);
    fireEvent.click(await bell());
    const link = await screen.findByRole("link", { name: /Ver novedades/ });
    expect(link).toHaveAttribute("href", available.latest!.url);
    expect(link).toHaveAttribute("rel", "noreferrer");
    expect(screen.queryByRole("button", { name: "Actualizar" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cómo actualizar" }));
    const dialog = await screen.findByRole("dialog", { name: "Actualizar a Discodrilo 1.2.0" });
    expect(
      (within(dialog).getByRole("textbox", {
        name: "Actualizar con el script",
      }) as HTMLTextAreaElement).value,
    ).toBe(
      "curl -fsSLO https://raw.githubusercontent.com/EzequielPL/Discodrilo/v1.2.0/scripts/discodrilo-update.sh\nsudo sh discodrilo-update.sh",
    );
  });

  test("con una versión fija de la imagen, explica qué cambiar", async () => {
    setup({ ...available, installer: { state: "pinned", last_result: null } });
    fireEvent.click(await bell());
    fireEvent.click(await screen.findByRole("button", { name: "Cómo actualizar" }));
    expect(await screen.findByText(/usa una versión fija de la imagen/)).toBeInTheDocument();
  });
});

describe("actualizar desde Discodrilo", () => {
  async function start(after: UpdateStatus) {
    const result = setup([ready, after], {
      "POST /admin/updates/install": { status: 202, body: installing },
    });
    fireEvent.click(await bell());
    fireEvent.click(await screen.findByRole("button", { name: "Actualizar" }));
    const confirm = await screen.findByRole("dialog", { name: "¿Actualizar a Discodrilo 1.2.0?" });
    expect(result.calls.some((call) => call.method === "POST")).toBe(false);
    fireEvent.click(within(confirm).getByRole("button", { name: "Actualizar" }));
    await screen.findByRole("dialog", { name: "Actualizando Discodrilo…" });
    return result;
  }
  const poll = (client: ReturnType<typeof setup>["client"]) =>
    act(() => client.refetchQueries({ queryKey: updatesKey }));

  test("pide confirmación, espera y recarga con la versión nueva", async () => {
    const { client, calls } = await start({
      ...available,
      current_version: "1.2.0",
      update_available: false,
      installer: { state: "ready", last_result: null },
    });
    const post = calls.find((call) => call.method === "POST")!;
    expect(post.headers["X-CSRF-Token"]).toBe("csrf-ana");
    await poll(client);
    await waitFor(() => expect(reload).toHaveBeenCalledOnce());
    expect(sessionStorage.getItem("discodrilo:recien-actualizado")).toBe("1.2.0");
  });

  test("mientras el servidor está cerrado, sigue esperando", async () => {
    const { client, fetchMock } = await start(ready);
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    await poll(client);
    expect(screen.getByRole("dialog", { name: "Actualizando Discodrilo…" })).toBeInTheDocument();
  });

  test.each([
    ["failed" as const, assertive, "No se pudo actualizar."],
    ["unchanged" as const, polite, "todavía no está publicada"],
  ])("si acaba en %s, lo dice y se puede volver a intentar", async (last_result, region, text) => {
    const { client } = await start({ ...ready, installer: { state: "ready", last_result } });
    await poll(client);
    await waitFor(() => expect(region()).toHaveTextContent(text));
    expect(screen.queryByRole("dialog", { name: "Actualizando Discodrilo…" })).toBeNull();
    expect(reload).not.toHaveBeenCalled();
    fireEvent.click(await bell());
    const panel = await screen.findByRole("dialog", { name: "Notificaciones" });
    expect(panel).toHaveTextContent(text);
    expect(within(panel).getByRole("button", { name: "Actualizar" })).toBeEnabled();
  });

  test("tras la recarga lo confirma una sola vez", async () => {
    sessionStorage.setItem("discodrilo:recien-actualizado", "1.1.1");
    setup(upToDate);
    await waitFor(() =>
      expect(polite()).toHaveTextContent("Discodrilo se actualizó a la versión 1.1.1."),
    );
    expect(sessionStorage.getItem("discodrilo:recien-actualizado")).toBeNull();
  });

  test("si se actualizó por otro lado, ofrece recargar sin hacerlo", async () => {
    const { client } = setup([available, { ...upToDate, current_version: "1.2.0" }]);
    await screen.findByRole("button", { name: "Notificaciones 1 nueva" });
    await poll(client);
    expect(reload).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "Recargar" }));
    expect(reload).toHaveBeenCalledOnce();
  });
});

describe("Ajustes", () => {
  const route = "/admin/ajustes";

  test("versión instalada, última versión y su enlace en el menú", async () => {
    setup(upToDate, { route });
    expect(await screen.findByRole("heading", { name: "Ajustes", level: 1 })).toBeInTheDocument();
    expect(await screen.findByText("Tienes la última versión.")).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Principal" });
    expect(within(nav).getByRole("link", { name: "Ajustes" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  test("antes de la primera consulta no dice que esté al día", async () => {
    setup({ ...upToDate, checked_at: null, latest: null }, { route });
    expect(await screen.findByText("Todavía no se ha comprobado")).toBeInTheDocument();
    expect(screen.queryByText("Tienes la última versión.")).toBeNull();
  });

  test("«Buscar ahora» actualiza los datos y dice si falla", async () => {
    setup(upToDate, {
      route,
      "POST /admin/updates/check": [
        apiError(503, "UPDATE_CHECK_FAILED", "No se pudo consultar GitHub."),
        { body: available },
      ],
    });
    const button = await screen.findByRole("button", { name: "Buscar ahora" });
    fireEvent.click(button);
    expect(await screen.findByRole("alert")).toHaveTextContent(/GitHub/);
    fireEvent.click(await screen.findByRole("button", { name: "Buscar ahora" }));
    expect(await screen.findByRole("button", { name: "Cómo actualizar" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("el interruptor quita el aviso y el contador", async () => {
    const { calls } = setup(available, {
      route,
      "PATCH /admin/updates": { body: { ...available, enabled: false } },
    });
    const toggle = await screen.findByRole("switch", { name: "Avisar de versiones nuevas" });
    expect(toggle).toBeChecked();
    expect(toggle).toHaveAccessibleDescription(/No envía datos de tus archivos/);
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle).not.toBeChecked());
    expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ enabled: false });
    expect(await bell()).toHaveAccessibleName("Notificaciones");
    // La versión nueva se sigue viendo aquí.
    expect(screen.getByRole("button", { name: "Cómo actualizar" })).toBeInTheDocument();
  });

  test("un usuario no entra", async () => {
    setup(upToDate, { route, me: userMe });
    await screen.findByRole("navigation", { name: "Principal" });
    expect(screen.queryByRole("heading", { name: "Ajustes" })).toBeNull();
  });
});
