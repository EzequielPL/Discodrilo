/**
 * Opciones (índices, en su orden) que caben en una fila de `available` px detrás de
 * una primera fija. Si no caben todas se reserva sitio para el botón «+N más», y la
 * elegida (`selected`, -1 si es la fija) siempre sale: ocupa el sitio de la última
 * que cabría.
 */
export function fitChips({
  available,
  first,
  widths,
  more,
  gap,
  selected,
}: {
  available: number;
  first: number;
  widths: number[];
  more: number;
  gap: number;
  selected: number;
}): number[] {
  const all = widths.map((_, index) => index);
  const width = (shown: number[]) =>
    shown.reduce((total, index) => total + gap + (widths[index] ?? 0), first);
  // 0: aún sin medir.
  if (available === 0 || width(all) <= available) return all;

  for (let count = all.length - 1; count > 0; count--) {
    const shown = all.slice(0, count);
    if (selected >= count) shown[count - 1] = selected;
    if (width(shown) + gap + more <= available) return shown;
  }
  // No cabe ni una entera: la elegida, que puede encogerse, o ninguna.
  return selected < 0 ? [] : [selected];
}
