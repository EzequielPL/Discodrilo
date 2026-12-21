import { Download, Eye, FolderInput, FolderOpen, Pencil, Trash2, type LucideIcon } from "lucide-react";
import { Fragment, useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import type { Entry } from "@/types/api";
import { menuKeyDown, type EntryAction } from "./EntryMenu";

/** Margen mínimo entre el menú y el borde de la ventana. */
const EDGE = 8;

/** Punto relativo a la esquina superior izquierda de la fila. */
export interface MenuPoint {
  x: number;
  y: number;
}

interface ContextMenuProps {
  /** Lo que recibe la acción: la fila pulsada o toda la selección que la incluye. */
  targets: Entry[];
  /** Fila sobre la que se abre. */
  anchor: HTMLElement;
  /**
   * Dónde se abre, relativo a la fila (el puntero, o bajo la fila si se abre con
   * el teclado). Relativo y no absoluto: al seleccionar la fila aparece la barra
   * contextual y la lista baja, y el menú debe seguir junto a la fila.
   */
  offset: MenuPoint;
  canEdit: boolean;
  onAction: (action: EntryAction) => void;
  /** `restoreFocus`: Escape o Tab devuelven el foco a la fila; un clic fuera, no. */
  onClose: (restoreFocus: boolean) => void;
}

interface Item {
  action: EntryAction;
  label: string;
  icon: LucideIcon;
  /** Atajo del listado que hace lo mismo: se muestra a la derecha (ADR 0027 §80). */
  shortcut?: { label: string; aria: string };
  danger?: boolean;
}

/**
 * Menú contextual del listado en escritorio (ADR 0027 §80): clic derecho, tecla
 * Menú o Mayús+F10 sobre una fila. Ofrece las mismas acciones que la barra
 * contextual, según permiso, agrupadas (abrir · editar · eliminar). Se abre
 * junto al puntero sin salirse de la ventana y se cierra con Escape, Tab, un
 * clic fuera, al desplazar o al cambiar el tamaño de la ventana.
 */
export function ContextMenu({ targets, anchor, offset, canEdit, onAction, onClose }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  /** Posición de la fila al colocar el menú: un desplazamiento que no la mueve no lo cierra. */
  const anchorTop = useRef(0);
  const single = targets.length === 1 ? targets[0] : undefined;

  const groups: Item[][] = [
    [
      ...(single
        ? [
            {
              action: "open",
              label: "Abrir",
              icon: single.kind === "dir" ? FolderOpen : Eye,
              shortcut: { label: "Intro", aria: "Enter" },
            } satisfies Item,
          ]
        : []),
      { action: "download", label: "Descargar", icon: Download },
    ],
    canEdit
      ? [
          ...(single
            ? [
                {
                  action: "rename",
                  label: "Renombrar",
                  icon: Pencil,
                  shortcut: { label: "F2", aria: "F2" },
                } satisfies Item,
              ]
            : []),
          { action: "move", label: "Mover a…", icon: FolderInput },
        ]
      : [],
    canEdit
      ? [
          {
            action: "delete",
            label: "Eliminar",
            icon: Trash2,
            shortcut: { label: "Supr", aria: "Delete" },
            danger: true,
          },
        ]
      : [],
  ];
  const visible = groups.filter((group) => group.length > 0);

  // Antes de pintarse (ya con la lista en su sitio): se coloca en el punto y, si
  // no cabe, se abre hacia el otro lado (y crece desde esa esquina).
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const row = anchor.getBoundingClientRect();
    anchorTop.current = row.top;
    const point = { x: row.left + offset.x, y: row.top + offset.y };
    // offsetWidth/Height: sin la escala de la entrada (getBoundingClientRect la incluye).
    const width = menu.offsetWidth;
    const height = menu.offsetHeight;
    const flipX = point.x + width > window.innerWidth - EDGE;
    const flipY = point.y + height > window.innerHeight - EDGE;
    const left = flipX ? point.x - width : point.x;
    const top = flipY ? point.y - height : point.y;
    menu.style.left = `${Math.max(EDGE, left)}px`;
    menu.style.top = `${Math.max(EDGE, top)}px`;
    menu.style.transformOrigin = `${flipY ? "bottom" : "top"} ${flipX ? "right" : "left"}`;
  }, [anchor, offset]);

  useEffect(() => {
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, []);

  // Si la fila desaparece (p. ej. al recargar el listado), el menú no tiene sentido.
  useEffect(() => {
    if (!anchor.isConnected) onClose(false);
  });

  useEffect(() => {
    const dismiss = () => onClose(false);
    // Solo si la fila se ha movido: al abrir, la barra contextual puede recortar
    // el desplazamiento de la caja del listado sin mover la fila.
    function onScroll() {
      if (Math.abs(anchor.getBoundingClientRect().top - anchorTop.current) > 1) dismiss();
    }
    function onPointerDown(event: PointerEvent) {
      if (!menuRef.current?.contains(event.target as Node)) dismiss();
    }
    // En captura: también el desplazamiento de la caja del listado (no burbujea).
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", dismiss);
    window.addEventListener("blur", dismiss);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("blur", dismiss);
    };
  }, [anchor, onClose]);

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={single ? `Acciones de ${single.name}` : `Acciones de ${targets.length} elementos`}
      onKeyDown={(event) => menuKeyDown(event, () => onClose(true))}
      onContextMenu={(event) => event.preventDefault()}
      // Entrada breve (solo opacidad y escala, desde la esquina del puntero); sin
      // movimiento si el sistema lo pide (regla global de index.css).
      className="fixed z-40 flex min-w-56 flex-col rounded-lg border border-line bg-surface p-1 text-sm shadow-lg transition-[opacity,scale] duration-150 ease-out starting:scale-95 starting:opacity-0"
    >
      {!single && (
        <p aria-hidden="true" className="px-3 pt-1.5 pb-1 text-xs font-medium text-muted">
          {targets.length} elementos seleccionados
        </p>
      )}
      {visible.map((group, index) => (
        <Fragment key={group[0]?.action}>
          {index > 0 && <div role="separator" className="mx-2 my-1 h-px bg-line" />}
          {group.map(({ action, label, icon: Icon, shortcut, danger }) => (
            <button
              key={action}
              type="button"
              role="menuitem"
              tabIndex={-1}
              aria-keyshortcuts={shortcut?.aria}
              onClick={() => onAction(action)}
              // 36 px (a escala 1): densidad de menú de escritorio, solo para puntero.
              // El anillo de foco, por dentro y, en Eliminar, en su color (con `!`: la
              // regla global de :focus-visible de index.css está fuera de las capas).
              className={`group flex min-h-9 items-center gap-3 rounded-sm px-3 text-left outline-offset-[-2px]! ${
                danger
                  ? "text-danger hover:bg-danger-soft focus-visible:bg-danger-soft focus-visible:outline-danger!"
                  : "text-fg hover:bg-selection focus-visible:bg-selection"
              }`}
            >
              <Icon
                aria-hidden="true"
                className={`size-4 shrink-0 ${danger ? "" : "text-muted group-hover:text-fg group-focus-visible:text-fg"}`}
              />
              <span className="flex-1">{label}</span>
              {shortcut && (
                <kbd
                  aria-hidden="true"
                  className={`pl-6 text-xs ${danger ? "text-danger" : "text-muted"}`}
                >
                  {shortcut.label}
                </kbd>
              )}
            </button>
          ))}
        </Fragment>
      ))}
    </div>,
    document.body,
  );
}
