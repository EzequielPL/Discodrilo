import { useId, useLayoutEffect, useRef, useState } from "react";
import { countText } from "@/features/explorer/BatchSummary";
import { fitChips } from "./fitChips";

export interface FolderOption {
  id: string;
  name: string;
  count: number;
}

const GAP = 8; // `gap-2`

const CHIP =
  "inline-flex min-h-11 items-center gap-2 whitespace-nowrap rounded-full border px-3 text-sm font-medium sm:min-h-9 sm:px-3.5";
const MORE = `${CHIP} shrink-0 border-dashed border-control text-accent`;

function ChipContent({ name, count }: { name: string; count: number }) {
  return (
    <>
      <span className="max-w-40 truncate" title={name}>
        {name}
      </span>
      <span
        aria-hidden="true"
        className="text-xs tabular-nums text-muted group-has-[:checked]:text-on-accent"
      >
        {count}
      </span>
      <span className="sr-only">, {countText(count)}</span>
    </>
  );
}

interface FolderFilterProps {
  options: FolderOption[];
  total: number;
  /** Carpeta elegida; `null`, «Todas». */
  selected: string | null;
  onSelect: (id: string | null) => void;
}

/**
 * Filtro por carpeta en una fila: «Todas» y una opción por carpeta, con su número
 * de elementos. Las que no caben quedan tras «+N más», que las despliega en el
 * sitio (ADR 0027 §92).
 */
export function FolderFilter({ options, total, selected, onSelect }: FolderFilterProps) {
  const groupName = useId();
  const [expanded, setExpanded] = useState(false);
  const chips = [{ id: null, name: "Todas", count: total }, ...options];
  const { ref, sizes } = useChipSizes(JSON.stringify(chips));

  const shown = fitChips({
    ...sizes,
    gap: GAP,
    selected: options.findIndex((option) => option.id === selected),
  });
  const hidden = options.length - shown.length;
  const visible = expanded
    ? chips
    : chips.filter((chip, index) => chip.id === null || shown.includes(index - 1));

  return (
    <div className="relative">
      {/* Copia invisible con todas, para medirlas sin que la fila salte. */}
      <div
        ref={ref}
        aria-hidden="true"
        className="invisible absolute inset-x-0 h-0 overflow-hidden"
      >
        <div className="flex w-max">
          {chips.map((chip) => (
            <span key={chip.id} data-chip className={CHIP}>
              <ChipContent name={chip.name} count={chip.count} />
            </span>
          ))}
          <span data-chip className={MORE}>
            +{options.length} más
          </span>
        </div>
      </div>

      <div className={`flex gap-2 ${expanded ? "flex-wrap" : ""}`}>
        <div role="radiogroup" aria-label="Filtrar por carpeta" className="contents">
          {visible.map((chip) => (
            <label
              key={chip.id}
              className={`group relative cursor-pointer border-line bg-surface transition-colors duration-150 hover:border-control has-[:checked]:border-accent has-[:checked]:bg-accent has-[:checked]:text-on-accent has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent ${CHIP} ${
                // Solo la elegida se encoge, si ni sola cabe entera.
                chip.id !== null && chip.id === selected ? "min-w-0" : "shrink-0"
              }`}
            >
              <input
                type="radio"
                name={groupName}
                checked={chip.id === selected}
                onChange={() => onSelect(chip.id)}
                className="sr-only"
              />
              <ChipContent name={chip.name} count={chip.count} />
            </label>
          ))}
        </div>
        {hidden > 0 && (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
            className={`cursor-pointer transition-colors duration-150 hover:bg-selection ${MORE}`}
          >
            {expanded ? "Ver menos" : `+${hidden} más`}
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Ancho disponible y el de cada opción de la copia invisible. Se mide antes de
 * pintar, y otra vez si cambian las opciones (`content`), la ventana o la fuente.
 */
function useChipSizes(content: string) {
  const ref = useRef<HTMLDivElement>(null);
  const [sizes, setSizes] = useState({
    available: 0,
    first: 0,
    widths: [] as number[],
    more: 0,
  });
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const measure = () => {
      // Hacia arriba: con decimales, una suma justa no debe desbordar.
      const widths = [...box.querySelectorAll("[data-chip]")].map((chip) =>
        Math.ceil(chip.getBoundingClientRect().width),
      );
      const first = widths.shift() ?? 0;
      const more = widths.pop() ?? 0;
      setSizes({ available: box.clientWidth, first, widths, more });
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(box);
    if (box.firstElementChild) observer?.observe(box.firstElementChild);
    return () => observer?.disconnect();
  }, [content]);
  return { ref, sizes };
}
