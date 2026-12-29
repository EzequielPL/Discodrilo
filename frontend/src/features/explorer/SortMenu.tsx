import { ArrowDownWideNarrow, Check, ChevronDown } from "lucide-react";
import { useMenuButton } from "@/components/ui/menu";
import type { SortKey, SortOrder } from "@/types/api";

export interface Sort {
  key: SortKey;
  order: SortOrder;
}

const COMMON = [
  { key: "name", order: "asc", label: "Nombre: A–Z" },
  { key: "name", order: "desc", label: "Nombre: Z–A" },
  { key: "modified", order: "desc", label: "Fecha: reciente a antiguo" },
  { key: "modified", order: "asc", label: "Fecha: antiguo a reciente" },
] as const;
/** Una carpeta no tiene tamaño ni otro tipo: solo si hay archivos. */
const FILES_ONLY = [
  { key: "size", order: "desc", label: "Tamaño: mayor a menor" },
  { key: "size", order: "asc", label: "Tamaño: menor a mayor" },
  { key: "kind", order: "asc", label: "Tipo" },
] as const;

function sortText({ key, order }: Sort): string {
  const option = [...COMMON, ...FILES_ONLY].find(
    (item) => item.key === key && item.order === order,
  );
  // El tipo al revés solo se elige en la cabecera de su columna.
  return option?.label ?? "Tipo, al revés";
}

/**
 * Orden del listado, a la izquierda de «Vista» (ADR 0027 §110): el mismo botón en todos los
 * casos, haya o no cabeceras de columna. Si no cabe, solo el icono.
 */
export function SortMenu({
  sort,
  hasFiles,
  onChange,
}: {
  sort: Sort;
  hasFiles: boolean;
  onChange: (sort: Sort) => void;
}) {
  const { open, close, buttonRef, menuRef, buttonProps, menuProps } = useMenuButton();
  const text = sortText(sort);
  return (
    // En móvil el menú se alinea con el borde de la barra: con el del botón se saldría.
    <div className="sm:relative">
      <button
        ref={buttonRef}
        type="button"
        {...buttonProps}
        title={`Ordenar. Ahora: ${text}`}
        className="inline-flex h-11 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-sm font-medium whitespace-nowrap text-fg hover:bg-selection aria-expanded:bg-selection sm:px-3.5"
      >
        <ArrowDownWideNarrow aria-hidden="true" className="size-4.5 shrink-0 text-muted" />
        <span className="sr-only">Orden: </span>
        <span className="@max-[52rem]:sr-only">{text}</span>
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted" />
      </button>
      {open && (
        <div
          ref={menuRef}
          {...menuProps}
          aria-label="Orden"
          className="absolute top-full right-0 z-30 mt-1 flex min-w-56 flex-col rounded-md border border-line bg-surface p-1 text-sm shadow-lg"
        >
          {[...COMMON, ...(hasFiles ? FILES_ONLY : [])].map(({ key, order, label }) => {
            const checked = sort.key === key && sort.order === order;
            return (
              <button
                key={label}
                type="button"
                role="menuitemradio"
                aria-checked={checked}
                tabIndex={-1}
                onClick={() => {
                  close();
                  if (!checked) onChange({ key, order });
                }}
                className="flex min-h-11 items-center gap-2 rounded-sm px-3 text-left text-fg outline-offset-[-2px] hover:bg-selection focus-visible:bg-selection aria-checked:bg-selection aria-checked:font-medium aria-checked:text-accent sm:min-h-9"
              >
                <Check
                  aria-hidden="true"
                  className={`size-4 shrink-0 ${checked ? "" : "invisible"}`}
                />
                {label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
