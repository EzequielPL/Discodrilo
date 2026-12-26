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
    "GET /admin/shares": { body: { shares: [] } },
    "GET /admin/disks": { body: { disks: [] } },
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

const reload = vi.fn();

beforeEach(() => {
  localStorage.clear();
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

  test("lleva a las novedades y a la guía para actualizar", async () => {
    setup(available);
    fireEvent.click(await bell());
    const link = await screen.findByRole("link", { name: /Ver novedades/ });
    expect(link).toHaveAttribute("href", available.latest!.url);
    expect(link).toHaveAttribute("rel", "noreferrer");
    fireEvent.click(screen.getByRole("button", { name: "Cómo actualizar" }));
    expect(screen.queryByRole("dialog", { name: "Notificaciones" })).toBeNull();
    expect(
      await screen.findByRole("dialog", { name: "Actualizar a Discodrilo 1.2.0" }),
    ).toBeInTheDocument();
  });
});

describe("guía «Cómo actualizar»", () => {
  async function openGuide() {
    fireEvent.click(await bell());
    fireEvent.click(await screen.findByRole("button", { name: "Cómo actualizar" }));
    return screen.findByRole("dialog", { name: "Actualizar a Discodrilo 1.2.0" });
  }

  test("primero la copia y órdenes que sirven en cualquier terminal", async () => {
    setup(available);
    const guide = await openGuide();
    const commands = within(guide).getAllByRole<HTMLTextAreaElement>("textbox");
    expect(commands.map((command) => command.value)).toEqual([
      "docker stop discodrilo\ndocker cp discodrilo:/data discodrilo-copia",
      "docker compose pull\ndocker compose up -d",
      "docker pull ghcr.io/ezequielpl/discodrilo:latest\ndocker rename discodrilo discodrilo-anterior",
      "docker inspect discodrilo-anterior",
      "docker rm discodrilo-anterior",
    ]);
    expect(within(guide).getByText(/versión fija/)).toHaveTextContent("por 1.2.0.");
    // Empieza por arriba, no en el botón del final.
    expect(within(guide).getByText(/Ejecuta estas órdenes/)).toHaveFocus();
  });

  test("copia cada orden y, si no puede, lo dice", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...window.navigator, clipboard: { writeText } });
    setup(available);
    const guide = await openGuide();
    const copy = within(guide).getByRole("button", { name: "Copiar: Guardar una copia" });
    fireEvent.click(copy);
    const command = within(guide).getByRole("textbox", { name: "Guardar una copia" });
    await waitFor(() => expect(command).toHaveAccessibleDescription("Copiado."));
    expect(writeText).toHaveBeenCalledWith(
      "docker stop discodrilo\ndocker cp discodrilo:/data discodrilo-copia",
    );

    writeText.mockRejectedValue(new Error("bloqueado"));
    fireEvent.click(copy);
    await waitFor(() => expect(command).toHaveAccessibleDescription(/No se pudo copiar/));
  });

  test("sigue abierta con el servidor parado y al cerrarla ofrece recargar", async () => {
    let server: "antes" | "parado" | "después" = "antes";
    const down = apiError(502, "BAD_GATEWAY", "Sin servidor.");
    const { client } = setup(available, {
      "GET /me": () => (server === "parado" ? down : { body: adminMe }),
      "GET /admin/updates": () =>
        server === "parado"
          ? down
          : {
              body:
                server === "antes"
                  ? available
                  : { ...available, current_version: "1.2.0", update_available: false },
            },
    });
    const guide = await openGuide();
    server = "parado";
    await act(() => client.refetchQueries());
    expect(guide).toBeInTheDocument();
    server = "después";
    await act(() => client.refetchQueries());
    expect(guide).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Recargar" })).toBeNull();

    fireEvent.click(within(guide).getByRole("button", { name: "Entendido" }));
    fireEvent.click(await screen.findByRole("button", { name: "Recargar" }));
    expect(reload).toHaveBeenCalledOnce();
  });
});

describe("servidor actualizado con la página abierta", () => {
  test("ofrece recargar sin hacerlo", async () => {
    const { client } = setup([available, { ...upToDate, current_version: "1.2.0" }]);
    await screen.findByRole("button", { name: "Notificaciones 1 nueva" });
    await act(() => client.refetchQueries({ queryKey: updatesKey }));
    await waitFor(() =>
      expect(polite()).toHaveTextContent("Discodrilo se actualizó a la versión 1.2.0."),
    );
    expect(reload).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Recargar" }));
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
