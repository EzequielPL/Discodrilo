import { Download, Eye, FolderInput, FolderOpen, Pencil, Trash2, type LucideIcon } from "lucide-react";
import { Fragment, useEffect, useLayoutEffect, useRef, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import type { Entry } from "@/types/api";
import { menuKeyDown, type EntryAction } from "./EntryMenu";

/** Margen mínimo entre el menú y el borde de la ventana. */
const EDGE = 8;

/** Punto relativo a la esquina superior izquierda del elemento sobre el que se abre. */
export interface MenuPoint {
  x: number;
  y: number;
}

/**
 * Dónde abrir el menú sobre `event.currentTarget`: en el puntero o, si las
 * coordenadas caen fuera (desde el teclado, en algunos navegadores), debajo.
 */
export function menuOffset(event: MouseEvent<HTMLElement>): MenuPoint {
  const rect = event.currentTarget.getBoundingClientRect();
  const x = event.clientX - rect.left;
  const y = event.clientY - rect.top;
  const inside = x >= 0 && x <= rect.width && y >= 0 && y <= rect.height;
  return inside ? { x, y } : { x: 0, y: rect.height };
}

export interface MenuItem {
  label: string;
  icon: LucideIcon;
  /** Atajo del listado que hace lo mismo: se muestra a la derecha (ADR 0027 §80). */
  shortcut?: { label: string; aria: string };
  danger?: boolean;
  onSelect: () => void;
}

interface AnchorProps {
  /** Fila, cabecera, tarjeta o enlace sobre el que se abre. */
  anchor: HTMLElement;
  /**
   * Dónde se abre, relativo al ancla (el puntero, o debajo si se abre con el
   * teclado). Relativo y no absoluto: al seleccionar la fila aparece la barra
   * contextual y la lista baja, y el menú debe seguir junto a la fila.
   */
  offset: MenuPoint;
  /** `restoreFocus`: Escape o Tab devuelven el foco al ancla; un clic fuera, no. */
  onClose: (restoreFocus: boolean) => void;
}

interface EntryContextMenuProps extends AnchorProps {
  /** Lo que recibe la acción: la fila pulsada o toda la selección que la incluye. */
  targets: Entry[];
  canEdit: boolean;
  onAction: (action: EntryAction) => void;
}

/**
 * Menú de los elementos del listado (ADR 0027 §80): sobre una fila o, con algo
 * seleccionado, sobre la cabecera de columnas (§94). Ofrece las mismas acciones
 * que la barra contextual, según permiso, agrupadas (abrir · editar · eliminar).
 */
export function EntryContextMenu({ targets, canEdit, onAction, ...anchor }: EntryContextMenuProps) {
  const single = targets.length === 1 ? targets[0] : undefined;
  const open: MenuItem = {
    label: "Abrir",
    icon: single?.kind === "dir" ? FolderOpen : Eye,
    shortcut: { label: "Intro", aria: "Enter" },
    onSelect: () => onAction("open"),
  };
  const rename: MenuItem = {
    label: "Renombrar",
    icon: Pencil,
    shortcut: { label: "F2", aria: "F2" },
    onSelect: () => onAction("rename"),
  };
  const groups: MenuItem[][] = [
    [
      ...(single ? [open] : []),
      { label: "Descargar", icon: Download, onSelect: () => onAction("download") },
    ],
  ];
  if (canEdit) {
    groups.push(
      [
        ...(single ? [rename] : []),
        { label: "Mover a…", icon: FolderInput, onSelect: () => onAction("move") },
      ],
      [
        {
          label: "Eliminar",
          icon: Trash2,
          shortcut: { label: "Supr", aria: "Delete" },
          danger: true,
          onSelect: () => onAction("delete"),
        },
      ],
    );
  }
  return (
    <ContextMenu
      {...anchor}
      label={single ? `Acciones de ${single.name}` : `Acciones de ${targets.length} elementos`}
      heading={single ? undefined : `${targets.length} elementos seleccionados`}
      groups={groups}
    />
  );
}

interface ContextMenuProps extends AnchorProps {
  label: string;
  /** Texto sobre las opciones: a qué afecta el menú cuando no es evidente. */
  heading?: string;
  /** Opciones por grupos, separados por una línea; los vacíos no se muestran. */
  groups: MenuItem[][];
}

/**
 * Menú contextual de escritorio (ADR 0027 §80 y §94): clic derecho, tecla Menú o
 * Mayús+F10. Se abre junto al puntero sin salirse de la ventana y se cierra con
 * Escape, Tab, un clic fuera, al desplazar o al cambiar el tamaño de la ventana.
 */
export function ContextMenu({ label, heading, groups, anchor, offset, onClose }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  /** Posición del ancla al colocar el menú: un desplazamiento que no la mueve no lo cierra. */
  const anchorTop = useRef(0);
  const visible = groups.filter((group) => group.length > 0);

  // Antes de pintarse (ya con la lista en su sitio): se coloca en el punto y, si
  // no cabe, se abre hacia el otro lado (y crece desde esa esquina).
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const rect = anchor.getBoundingClientRect();
    anchorTop.current = rect.top;
    const point = { x: rect.left + offset.x, y: rect.top + offset.y };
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

  // Si el ancla desaparece (p. ej. al recargar el listado), el menú no tiene sentido.
  useEffect(() => {
    if (!anchor.isConnected) onClose(false);
  });

  useEffect(() => {
    const dismiss = () => onClose(false);
    // Solo si el ancla se ha movido: al abrir, la barra contextual puede recortar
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
      aria-label={label}
      onKeyDown={(event) => menuKeyDown(event, () => onClose(true))}
      onContextMenu={(event) => event.preventDefault()}
      // Entrada breve (solo opacidad y escala, desde la esquina del puntero); sin
      // movimiento si el sistema lo pide (regla global de index.css).
      className="fixed z-40 flex min-w-56 max-w-80 flex-col rounded-lg border border-line bg-surface p-1 text-sm shadow-lg transition-[opacity,scale] duration-150 ease-out starting:scale-95 starting:opacity-0"
    >
      {heading && (
        <p aria-hidden="true" className="truncate px-3 pt-1.5 pb-1 text-xs font-medium text-muted">
          {heading}
        </p>
      )}
      {visible.map((group, index) => (
        <Fragment key={group[0]?.label}>
          {index > 0 && <div role="separator" className="mx-2 my-1 h-px bg-line" />}
          {group.map(({ label: text, icon: Icon, shortcut, danger, onSelect }) => (
            <button
              key={text}
              type="button"
              role="menuitem"
              tabIndex={-1}
              aria-keyshortcuts={shortcut?.aria}
              onClick={onSelect}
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
              <span className="flex-1">{text}</span>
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
