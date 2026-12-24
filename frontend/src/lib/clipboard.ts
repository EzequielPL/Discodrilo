/**
 * Copia al portapapeles. La API asíncrona solo existe en contextos seguros
 * (HTTPS o localhost); Discodrilo suele servirse por HTTP en la red local, así que
 * se recurre a seleccionar el campo y execCommand como alternativa.
 */
export async function writeClipboard(
  text: string,
  input: HTMLInputElement | HTMLTextAreaElement | null,
): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Sigue con la alternativa.
    }
  }
  if (!input) return false;
  input.focus();
  input.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  }
}
