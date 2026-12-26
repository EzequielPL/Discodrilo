import {
  CircleCheck,
  CircleMinus,
  Download,
  Eye,
  FolderInput,
  FolderOpen,
  Pencil,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useId, useRef, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import type { Entry } from "@/types/api";

export type EntryAction = "open" | "select" | "download" | "rename" | "move" | "delete";

interface EntryMenuProps {
  entry: Entry;
  selected: boolean;
  canEdit: boolean;
  onAction: (action: EntryAction) => void;
  onClose: () => void;
}

interface Item {
  action: EntryAction;
  label: string;
  icon: LucideIcon;
  danger?: boolean;
}

/**
 * Menú por elemento del navegador móvil (§7): hoja inferior con las mismas
 * acciones que la barra de herramientas y «Seleccionar», la alternativa a la
 * pulsación larga (las carpetas no tienen casilla). Flechas para moverse, Escape para cerrar.
 * Quien lo abre devuelve el foco al botón «⋯» al cerrarlo.
 */
export function EntryMenu({ entry, selected, canEdit, onAction, onClose }: EntryMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  const items: Item[] = [
    entry.kind === "dir"
      ? { action: "open", label: "Abrir", icon: FolderOpen }
      : { action: "open", label: "Abrir", icon: Eye },
    ...(entry.kind === "file"
      ? [{ action: "download", label: "Descargar", icon: Download } as Item]
      : []),
    selected
      ? { action: "select", label: "Quitar de la selección", icon: CircleMinus }
      : { action: "select", label: "Seleccionar", icon: CircleCheck },
    ...(canEdit
      ? [
          { action: "rename", label: "Renombrar", icon: Pencil } as Item,
          { action: "move", label: "Mover a…", icon: FolderInput } as Item,
          { action: "delete", label: "Eliminar", icon: Trash2, danger: true } as Item,
        ]
      : []),
  ];

  useEffect(() => {
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, []);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    menuKeyDown(event, onClose);
  }

  return createPortal(
    <div className="fixed inset-0 z-40 flex items-end">
      <button
        type="button"
        tabIndex={-1}
        aria-label="Cerrar menú"
        className="absolute inset-0 bg-black/40"
        onClick={onClose}
      />
      <div
        ref={menuRef}
        role="menu"
        aria-labelledby={titleId}
        onKeyDown={onKeyDown}
        className="relative w-full rounded-t-lg border-t border-line bg-surface p-2 pb-4"
      >
        <p id={titleId} className="truncate px-3 py-2 text-sm font-semibold">
          {entry.name}
        </p>
        {items.map(({ action, label, icon: Icon, danger }) => (
          <button
            key={action}
            type="button"
            role="menuitem"
            tabIndex={-1}
            onClick={() => onAction(action)}
            className={`flex min-h-12 w-full items-center gap-3 rounded-sm px-3 text-left text-base hover:bg-selection focus-visible:bg-selection ${
              danger ? "text-danger" : "text-fg"
            }`}
          >
            <Icon aria-hidden="true" className="size-5" />
            {label}
          </button>
        ))}
      </div>
    </div>,
    document.body,
  );
}

/**
 * Teclado común de los menús de elemento: flechas (con vuelta), Inicio y Fin
 * mueven el foco entre las opciones; Escape y Tab cierran.
 */
export function menuKeyDown(event: KeyboardEvent<HTMLElement>, onClose: () => void) {
  const items = [
    ...event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'),
  ];
  const index = items.indexOf(document.activeElement as HTMLElement);
  let next: number;
  switch (event.key) {
    case "ArrowDown":
      next = (index + 1) % items.length;
      break;
    case "ArrowUp":
      next = (index - 1 + items.length) % items.length;
      break;
    case "Home":
      next = 0;
      break;
    case "End":
      next = items.length - 1;
      break;
    case "Escape":
    case "Tab":
      event.preventDefault();
      onClose();
      return;
    default:
      return;
  }
  event.preventDefault();
  items[next]?.focus();
}
