/**
 * Coincidencias de la búsqueda dentro de un nombre, con el mismo criterio que
 * el backend (`search::fold`): NFKD, sin marcas combinantes y en minúsculas,
 * así que no distingue mayúsculas ni acentos (RF-10, ADR 0027 §49).
 */

const COMBINING_MARK = /\p{M}/u;

/** Plegado de un carácter (punto de código), como `fold` del backend. */
function foldChar(char: string): string {
  let out = "";
  for (const part of char.normalize("NFKD")) {
    if (!COMBINING_MARK.test(part)) out += part.toLowerCase();
  }
  return out;
}

/** Texto plegado entero (para la consulta). */
export function fold(text: string): string {
  let out = "";
  for (const char of text) out += foldChar(char);
  return out;
}

/**
 * Tramos `[inicio, fin)` del nombre original (índices UTF-16) que coinciden con
 * la consulta, sin solaparse. Si una coincidencia empieza o acaba dentro de un
 * carácter que se pliega en varios («ﬁ» → «fi»), se marca el carácter entero.
 */
export function matchRanges(name: string, query: string): [number, number][] {
  const needle = fold(query.trim());
  if (!needle) return [];

  // Texto plegado y, para cada unidad suya, el carácter original del que sale.
  let folded = "";
  const origin: { start: number; end: number }[] = [];
  let index = 0;
  for (const char of name) {
    const end = index + char.length;
    const piece = foldChar(char);
    folded += piece;
    for (let i = 0; i < piece.length; i += 1) origin.push({ start: index, end });
    index = end;
  }

  const ranges: [number, number][] = [];
  let from = 0;
  for (;;) {
    const at = folded.indexOf(needle, from);
    if (at < 0) break;
    const start = origin[at]!.start;
    const end = origin[at + needle.length - 1]!.end;
    const last = ranges.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else ranges.push([start, end]);
    from = at + needle.length;
  }
  return ranges;
}
