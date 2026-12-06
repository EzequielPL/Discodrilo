import { apiError, mockApi } from "../../tests/utils";
import { api, ApiError, NetworkError } from "./api";

describe("cliente API", () => {
  test("setup y login envían un X-CSRF-Token no vacío sin sesión", async () => {
    const { calls } = mockApi({
      "POST /auth/login": { body: { id: "u1", csrf_token: "abc" } },
      "POST /setup": { status: 201, body: { id: "u1", csrf_token: "abc" } },
    });
    await api.login({ username: "ana", password: "secreto123" });
    await api.setup({ username: "ana", password: "secreto123" });
    expect(calls.map((c) => c.headers["X-CSRF-Token"])).toEqual(["1", "1"]);
    expect(calls[0]?.body).toEqual({ username: "ana", password: "secreto123" });
  });

  test("las mutaciones autenticadas envían el token CSRF de GET /me; los GET no", async () => {
    const { calls, fetchMock } = mockApi({
      "GET /me": { body: { id: "u1", username: "ana", role: "admin", csrf_token: "tok-123" } },
      "PUT /me/password": { status: 204 },
      "DELETE /me/tokens/t1": { status: 204 },
      "PATCH /admin/users/u2": { body: { id: "u2" } },
      "POST /auth/logout": { status: 204 },
    });

    await api.me();
    await api.changePassword({ current_password: "a", new_password: "b" });
    await api.revokeToken("t1");
    await api.updateUser("u2", { role: "user" });
    await api.logout();

    expect(calls[0]?.headers["X-CSRF-Token"]).toBeUndefined();
    expect(calls.slice(1).map((c) => [c.method, c.headers["X-CSRF-Token"]])).toEqual([
      ["PUT", "tok-123"],
      ["DELETE", "tok-123"],
      ["PATCH", "tok-123"],
      ["POST", "tok-123"],
    ]);
    for (const [, init] of fetchMock.mock.calls) {
      expect(init?.credentials).toBe("same-origin");
    }
  });

  test("convierte el error del servidor en ApiError con mensaje y Retry-After", async () => {
    mockApi({
      "POST /auth/login": {
        ...apiError(429, "LOGIN_LOCKED", "Demasiados intentos."),
        headers: { "Retry-After": "42" },
      },
    });
    const error = await api.login({ username: "ana", password: "x" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 429,
      code: "LOGIN_LOCKED",
      message: "Demasiados intentos.",
      retryAfter: 42,
    });
  });

  test("un fallo de red o un 502 sin cuerpo del backend es NetworkError", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(api.shares()).rejects.toBeInstanceOf(NetworkError);

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("Bad gateway", { status: 502 })));
    await expect(api.shares()).rejects.toBeInstanceOf(NetworkError);
  });
});
