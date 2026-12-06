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
