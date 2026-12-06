const BASE = "http://discodrilo.invalid";
const AUTH_PATHS = new Set(["/login", "/bienvenida"]);

/**
 * Devuelve una ruta interna segura a la que volver tras el login, o "/".
 * Solo se aceptan rutas relativas de la propia app que empiezan por "/"
 * (sin "//", "/\", esquema ni caracteres de control) para evitar redirecciones abiertas.
 */
export function safeNext(raw: unknown): string {
  if (typeof raw !== "string" || !raw.startsWith("/")) return "/";
  if (raw.startsWith("//") || raw.startsWith("/\\")) return "/";
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(raw)) return "/";

  let url: URL;
  try {
    url = new URL(raw, BASE);
  } catch {
    return "/";
  }
  if (url.origin !== BASE) return "/";
  if (AUTH_PATHS.has(url.pathname)) return "/";
  return url.pathname + url.search + url.hash;
}
