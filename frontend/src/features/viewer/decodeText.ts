/**
 * Bytes → texto, con el mismo criterio que `read_file` de MCP (ADR 0027 §156): UTF-16 si
 * lo dice el BOM, UTF-8 si es válido y, si no, Windows-1252, la codificación de los textos
 * antiguos de Windows. Lo que es sobre todo UTF-8 con algún byte dañado sigue siendo UTF-8
 * y ese byte sale como U+FFFD.
 */
export function decodeText(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    const text = new TextDecoder("utf-8").decode(bytes);
    const broken = text.match(/\uFFFD/g)?.length ?? 0;
    const accented = text.match(/[^\0-\x7F]/gu)?.length ?? 0;
    if (bytes.includes(0) || accented > 2 * broken) return text;
    return new TextDecoder("windows-1252").decode(bytes);
  }
}
