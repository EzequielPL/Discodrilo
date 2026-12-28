import { ApiError, NetworkError } from "@/lib/api";
import { infoFromApiError, infoFromTusError, uploadErrorMessage } from "./errors";

function tusError(status: number, code?: string, method = "PATCH") {
  return {
    originalRequest: { getMethod: () => method },
    originalResponse: {
      getStatus: () => status,
      getBody: () => (code ? JSON.stringify({ error: { code, message: "x", request_id: "r" } }) : "<html>"),
    },
  };
}

describe("motivo legible de los errores de subida", () => {
  test.each([
    [507, "INSUFFICIENT_STORAGE", "Disco lleno"],
    [507, undefined, "Disco lleno"],
    [403, "SHARE_READ_ONLY", "Solo lectura"],
    [403, "FORBIDDEN", "Sin permiso"],
    [401, "UNAUTHENTICATED", "La sesión ha caducado"],
    [409, "CONFLICT", "La subida cambió en el servidor; reinténtalo"],
    [423, "UPLOAD_LOCKED", "El servidor aún procesa esta subida; reinténtalo en unos segundos"],
    [408, "TRANSFER_INTERRUPTED", "La transferencia se interrumpió; reinténtalo"],
    [409, "CROSS_DEVICE_OPERATION", "No se puede publicar: hay otro montaje dentro de la carpeta"],
    [404, "NOT_FOUND", "La subida ya no está disponible (caducó, se canceló o se quitó su carpeta)"],
    [400, "INVALID_INPUT", "Nombre o ruta no válidos"],
    [502, undefined, "Sin conexión con el servidor"],
    [500, "INTERNAL", "Error del servidor (500)"],
  ])("tus %i %s → %s", (status, code, message) => {
    expect(uploadErrorMessage(infoFromTusError(tusError(status, code)))).toBe(message);
  });

  test("409 al crear: destino ocupado; cupo de subidas lleno", () => {
    expect(uploadErrorMessage(infoFromTusError(tusError(409, "CONFLICT", "POST")))).toBe(
      "Ya hay otra subida en curso hacia este destino; si es tuya, está en Transferencias",
    );
    expect(uploadErrorMessage(infoFromTusError(tusError(409, "TOO_MANY_UPLOADS", "POST")))).toBe(
      "Tienes demasiadas subidas sin terminar; cancela alguna y reinténtalo",
    );
  });

  test("sin respuesta (red caída)", () => {
    expect(uploadErrorMessage(infoFromTusError(new Error("xhr")))).toBe("Sin conexión con el servidor");
    expect(uploadErrorMessage(infoFromApiError(new NetworkError()))).toBe(
      "Sin conexión con el servidor",
    );
  });

  test("errores de la API REST", () => {
    expect(uploadErrorMessage(infoFromApiError(new ApiError(507, "INSUFFICIENT_STORAGE", "x")))).toBe(
      "Disco lleno",
    );
    expect(uploadErrorMessage(infoFromApiError(new ApiError(403, "SHARE_READ_ONLY", "x")))).toBe(
      "Solo lectura",
    );
  });
});
