import { Check, LayoutGrid, List } from "lucide-react";
import { useId } from "react";
import type { FolderViewMode } from "./folderView";

const VIEWS = [
  { value: "lista", label: "Lista", icon: List },
  { value: "cuadricula", label: "Cuadrícula", icon: LayoutGrid },
] as const;

/** Vista de las carpetas: dos opciones unidas en una píldora; la activa lleva además un ✓. */
export function ViewSwitch({
  view,
  onChange,
}: {
  view: FolderViewMode;
  onChange: (view: FolderViewMode) => void;
}) {
  const name = useId();
  return (
    <div
      role="radiogroup"
      aria-label="Vista"
      className="inline-flex h-11 shrink-0 divide-x divide-line rounded-sm border border-line bg-surface"
    >
      {VIEWS.map(({ value, label, icon: Icon }) => (
        <label
          key={value}
          title={label}
          className="relative inline-flex min-w-12 items-center justify-center gap-1.5 px-3 text-muted transition-colors duration-150 first:rounded-l-[calc(var(--radius-sm)-1px)] last:rounded-r-[calc(var(--radius-sm)-1px)] hover:text-fg has-[:checked]:bg-selection has-[:checked]:text-accent has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-accent sm:min-w-13 sm:px-3.5"
        >
          <input
            type="radio"
            name={name}
            value={value}
            checked={value === view}
            onChange={() => onChange(value)}
            className="sr-only"
          />
          {value === view && <Check aria-hidden="true" className="size-4" />}
          <Icon aria-hidden="true" className="size-4.5" />
          <span className="sr-only">{label}</span>
        </label>
      ))}
    </div>
  );
}
