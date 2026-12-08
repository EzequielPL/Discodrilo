// Reglas de ADR 0023. El servidor vuelve a validar: esto solo adelanta el aviso.

const USERNAME_RE = /^[A-Za-z0-9._-]{1,64}$/;

/** Longitud en caracteres (puntos de código), como cuenta el servidor. */
const length = (value: string) => [...value].length;

export function validateUsername(value: string): string | null {
  if (value.length === 0) return "Escribe un nombre de usuario.";
  if (!USERNAME_RE.test(value)) {
    return "De 1 a 64 caracteres: letras sin acentos, números, punto, guion bajo o guion.";
  }
  return null;
}

export function validatePassword(value: string): string | null {
  const n = length(value);
  if (n < 8) return "La contraseña debe tener al menos 8 caracteres.";
  if (n > 1024) return "La contraseña no puede superar los 1024 caracteres.";
  return null;
}

export function validateConfirmation(password: string, confirmation: string): string | null {
  return password === confirmation ? null : "Las contraseñas no coinciden.";
}

export function validateTokenName(value: string): string | null {
  const n = length(value.trim());
  if (n === 0) return "Escribe un nombre para el token.";
  if (n > 64) return "El nombre no puede superar los 64 caracteres.";
  return null;
}

export type FieldErrors<K extends string> = Partial<Record<K, string>>;

/** Elimina las entradas nulas; devuelve null si no queda ningún error. */
export function collectErrors<K extends string>(
  errors: Record<K, string | null>,
): FieldErrors<K> | null {
  const result: FieldErrors<K> = {};
  let any = false;
  for (const key of Object.keys(errors) as K[]) {
    const message = errors[key];
    if (message) {
      result[key] = message;
      any = true;
    }
  }
  return any ? result : null;
}

/** Máximo de bytes UTF-8 de un nombre de archivo o carpeta (ADR 0025). */
export const MAX_NAME_BYTES = 255;

const encoder = new TextEncoder();

/**
 * Nombre nuevo al crear o renombrar (ADR 0025, punto 1): no vacío ni solo espacios,
 * sin `/`, `\` ni NUL, sin `.` inicial y como máximo 255 bytes. No se recorta.
 */
export function validateEntryName(value: string): string | null {
  if (value.trim().length === 0) return "Escribe un nombre.";
  if (value.startsWith(".")) return "El nombre no puede empezar por un punto.";
  if (/[/\\]/.test(value)) return "El nombre no puede contener «/» ni «\\».";
  if (value.includes("\0")) return "El nombre contiene caracteres no válidos.";
  if (encoder.encode(value).length > MAX_NAME_BYTES) {
    return "El nombre es demasiado largo (máximo 255 bytes).";
  }
  return null;
}

/** Máximo de rutas por petición en las operaciones múltiples (mover, borrar, ZIP). */
export const MAX_BATCH_PATHS = 1000;

export const BATCH_LIMIT_MESSAGE =
  "No se pueden procesar más de 1000 elementos a la vez. Reduce la selección e inténtalo de nuevo.";
