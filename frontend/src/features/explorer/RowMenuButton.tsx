import { Ellipsis } from "lucide-react";
import type { Entry } from "@/types/api";
import { stop } from "./useEntryList";

/** Botón «⋯» de una fila o de una tarjeta en móvil (menú por elemento). */
export function RowMenuButton({
  entry,
  tabIndex,
  onOpen,
}: {
  entry: Entry;
  tabIndex: 0 | -1;
  onOpen: (button: HTMLElement) => void;
}) {
  return (
    <button
      type="button"
      tabIndex={tabIndex}
      aria-haspopup="menu"
      aria-label={`Acciones de ${entry.name}`}
      disabled={entry.disabled}
      onPointerDown={stop}
      onClick={(event) => {
        event.stopPropagation();
        onOpen(event.currentTarget);
      }}
      className="inline-flex size-11 items-center justify-center rounded-sm text-muted hover:bg-selection hover:text-fg disabled:opacity-40"
    >
      <Ellipsis aria-hidden="true" className="size-5" />
    </button>
  );
}
