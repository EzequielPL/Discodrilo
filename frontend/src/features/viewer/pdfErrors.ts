// Mensajes para los errores de pdf.js. Se distinguen por `name` (no por clase)
// para no importar pdf.js fuera de su chunk.

export function pdfErrorMessage(error: unknown): string {
  const name = error instanceof Error || isNamed(error) ? error.name : "";
  switch (name) {
    case "PasswordException":
      return "Este PDF está protegido con contraseña y no se puede previsualizar.";
    case "InvalidPDFException":
    case "FormatError":
      return "El PDF está dañado o no es válido.";
    case "ResponseException": {
      const status = (error as { status?: number }).status;
      if (status === 404) return "No se encontró el archivo.";
      if (status === 403) return "No tienes acceso a este archivo.";
      return "No se pudo cargar el PDF.";
    }
    default:
      return "No se pudo mostrar el PDF.";
  }
}

function isNamed(value: unknown): value is { name: string } {
  return typeof value === "object" && value !== null && typeof (value as { name?: unknown }).name === "string";
}

/** Cancelaciones de render o de carga: no son errores para el usuario. */
export function isCancellation(error: unknown): boolean {
  return (
    (error instanceof Error || isNamed(error)) &&
    ["RenderingCancelledException", "AbortException", "AbortError"].includes(error.name)
  );
}
