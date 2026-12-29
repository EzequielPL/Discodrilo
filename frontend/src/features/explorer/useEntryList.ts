import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
  type SyntheticEvent,
} from "react";
import { useStrayClicks } from "@/lib/useStrayClicks";
import type { Entry } from "@/types/api";
import type { MenuPoint } from "./ContextMenu";
import { isShown, moveTarget, type ListLayout, type PageSize } from "./listNavigation";

const LONG_PRESS_MS = 500;
const LONG_PRESS_TOLERANCE = 10;

type MoveMode = "select" | "extend" | "focus";

/** Flechas, Inicio/Fin y Re Pág/Av Pág: Mayús extiende; Ctrl/Cmd solo mueve el foco. */
function moveMode(event: KeyboardEvent): MoveMode {
  if (event.shiftKey) return "extend";
  if (event.ctrlKey || event.metaKey) return "focus";
  return "select";
}

/** La celda de la casilla y el botón «⋯» no abren ni seleccionan la fila. */
export function stop(event: SyntheticEvent) {
  event.stopPropagation();
}

/** Llevan una posición a la vista: cada zona pone el suyo (están virtualizadas). */
export interface Scrollers {
  cards?: (index: number) => void;
  rows?: (index: number) => void;
}

interface EntryListOptions {
  entries: Entry[];
  layout: ListLayout;
  selection: ReadonlySet<string>;
  onSelectionChange: (next: Set<string>) => void;
  compact: boolean;
  onOpen: (entry: Entry) => void;
  /** F2 y Supr sobre un elemento (solo con permiso de edición). */
  onKeyCommand?: (command: "rename" | "delete", focused: Entry) => void;
  /**
   * Menú contextual de escritorio (ADR 0027 §80): clic derecho, tecla Menú o
   * Mayús+F10 sobre un elemento. Queda enfocado y, si no estaba en la selección,
   * pasa a ser el único seleccionado.
   */
  onRowContextMenu?: (entry: Entry, offset: MenuPoint, row: HTMLElement) => void;
  /** Ruta que debe recibir el foco cuando aparezca en el listado (p. ej. una carpeta nueva). */
  focusPath: string | null;
  onFocusHandled?: () => void;
  /** Contiene las dos zonas. */
  rootRef: RefObject<HTMLElement | null>;
  scrollers: RefObject<Scrollers>;
  pageSize: () => PageSize;
  /** `id` del texto «Enlace no disponible». */
  disabledHintId: string;
}

/**
 * Foco, selección y teclado de un listado, comunes a las carpetas (tarjetas o
 * filas) y a los archivos: un solo modelo sobre las posiciones de `entries`, aunque sean dos
 * rejillas. Es el teclado de un explorador de archivos: las flechas (y Inicio/Fin,
 * Re Pág/Av Pág) mueven el foco y dejan seleccionado solo ese elemento; con Mayús
 * extienden la selección desde el ancla; con Ctrl/Cmd mueven solo el foco. Espacio
 * alterna el enfocado, Intro abre, Ctrl+A selecciona todo y Escape limpia. Así
 * Supr, F2 y la barra actúan sobre lo que se ve seleccionado.
 * Ratón y tacto: clic (en el nombre abre y en el resto selecciona, ADR 0027 §142),
 * Mayús+clic (rango), Ctrl/Cmd+clic, doble clic y, en móvil, pulsación larga.
 */
export function useEntryList({
  entries,
  layout,
  selection,
  onSelectionChange,
  compact,
  onOpen,
  onKeyCommand,
  onRowContextMenu,
  focusPath,
  onFocusHandled,
  rootRef,
  scrollers,
  pageSize,
  disabledHintId,
}: EntryListOptions) {
  // El último elemento con foco y el de cada zona: cada una tiene su parada de
  // tabulador, y al volver a ella se sigue donde se estaba.
  const [focus, setFocus] = useState({ index: 0, card: 0, row: 0 });
  const hasRows = layout.first < layout.end;
  // -1: esa zona no tiene nada que enfocar.
  const activeCard = layout.cards === 0 ? -1 : focus.card < layout.cards ? focus.card : 0;
  const row = layout.first === 0 ? focus.index : focus.row;
  const activeRow = hasRows ? Math.max(layout.first, Math.min(row, layout.end - 1)) : -1;
  const activeIndex =
    activeRow < 0 || (activeCard >= 0 && focus.index < layout.first) ? activeCard : activeRow;

  function setFocusIndex(index: number) {
    setFocus((current) =>
      index < layout.first ? { ...current, index, card: index } : { ...current, index, row: index },
    );
  }

  const anchorRef = useRef<number | null>(null);
  // Elemento que debe recibir el foco cuando sea el activo y esté pintado.
  const focusPending = useRef<number | null>(null);

  /**
   * Da el foco al elemento pedido. Lo llaman las dos zonas tras cada render, porque
   * la fila puede no estar aún (recién montada, el virtualizador pinta después).
   * Solo si es el activo, que también cambia solo si la lista crece o encoge.
   */
  function settleFocus() {
    if (focusPending.current === null || focusPending.current !== activeIndex) return;
    const element = rootRef.current?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`);
    if (!element) return;
    focusPending.current = null;
    element.focus();
  }

  /** Lleva el foco a un elemento, sin tocar la selección. */
  function focusIndex(index: number) {
    if (index < layout.first) scrollers.current.cards?.(index);
    else scrollers.current.rows?.(index);
    focusPending.current = index;
    if (index === activeIndex) settleFocus();
    else setFocusIndex(index);
  }

  // Foco pedido desde fuera: en cuanto la ruta está cargada y a la vista (una
  // carpeta plegada se despliega antes, en EntryListing), se enfoca.
  useEffect(() => {
    if (!focusPath) return;
    const index = entries.findIndex((entry) => entry.path === focusPath);
    if (index < 0 || !isShown(index, layout)) return;
    onFocusHandled?.();
    anchorRef.current = index;
    focusIndex(index);
    // `focusIndex` y `layout` son nuevos en cada render; esto es lo que cuenta.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusPath, entries, activeIndex, layout.cards, layout.first, onFocusHandled]);

  function toggle(index: number) {
    const entry = entries[index];
    if (!entry || entry.disabled) return;
    const next = new Set(selection);
    if (next.has(entry.path)) next.delete(entry.path);
    else next.add(entry.path);
    anchorRef.current = index;
    onSelectionChange(next);
  }

  /** Deja seleccionado solo ese elemento (ninguno si es un enlace no disponible). */
  function selectOnly(index: number) {
    const entry = entries[index];
    if (!entry) return;
    anchorRef.current = index;
    onSelectionChange(entry.disabled ? new Set() : new Set([entry.path]));
  }

  /** Del ancla a `index`, en el orden del listado; las carpetas plegadas se saltan. */
  function selectRange(index: number, additive: boolean) {
    const anchor = anchorRef.current ?? index;
    const [from, to] = anchor <= index ? [anchor, index] : [index, anchor];
    const next = additive ? new Set(selection) : new Set<string>();
    for (let i = from; i <= to; i += 1) {
      const entry = entries[i];
      if (entry && !entry.disabled && isShown(i, layout)) next.add(entry.path);
    }
    onSelectionChange(next);
  }

  function moveFocus(target: number, mode: MoveMode) {
    if (mode === "extend") {
      // Sin ancla, el rango empieza en el elemento que tenía el foco.
      if (anchorRef.current === null) anchorRef.current = activeIndex;
      selectRange(target, false);
    } else if (mode === "select") {
      selectOnly(target);
    }
    focusIndex(target);
  }

  /**
   * Abre el menú contextual sobre un elemento, en el punto del puntero o (sin
   * `point`, desde el teclado) debajo: en una fila, tras la celda de la casilla.
   * Devuelve false si no hay menú (móvil o enlace no disponible).
   */
  function openContextMenu(index: number, element: HTMLElement, point?: MenuPoint): boolean {
    const entry = entries[index];
    if (!onRowContextMenu || !entry || entry.disabled) return false;
    setFocusIndex(index);
    if (!selection.has(entry.path)) selectOnly(index);
    const rect = element.getBoundingClientRect();
    const checkbox =
      index < layout.first
        ? undefined
        : element.querySelector('[role="gridcell"]')?.getBoundingClientRect();
    const offset = point
      ? { x: point.x - rect.left, y: point.y - rect.top }
      : { x: checkbox ? checkbox.right - rect.left : 0, y: rect.height };
    onRowContextMenu(entry, offset, element);
    return true;
  }

  function selectAll() {
    onSelectionChange(
      new Set(entries.filter((entry) => !entry.disabled).map((entry) => entry.path)),
    );
  }

  /**
   * Tras marcar casillas el foco se queda en la última: Supr, F2, Escape y Ctrl+A valen
   * igual que en una fila, pero solo sobre lo seleccionado. Lo demás es de la casilla.
   */
  function onCheckboxKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key.toLowerCase() === "a" && (event.ctrlKey || event.metaKey)) {
      selectAll();
      event.preventDefault();
      return;
    }
    const selected = entries.find((entry) => selection.has(entry.path));
    if (!selected) return;
    if (event.key === "Escape") onSelectionChange(new Set());
    else if (onKeyCommand && (event.key === "Delete" || event.key === "F2")) {
      if (!event.repeat) onKeyCommand(event.key === "F2" ? "rename" : "delete", selected);
    } else return;
    event.preventDefault();
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.target instanceof HTMLInputElement) {
      onCheckboxKeyDown(event);
      return;
    }
    // Solo tarjetas y filas: los botones conservan su teclado.
    if (!(event.target instanceof HTMLElement) || !event.target.hasAttribute("data-index")) return;
    if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
      if (openContextMenu(Number(event.target.dataset.index), event.target)) {
        event.preventDefault();
      }
      return;
    }
    const target = moveTarget(event.key, activeIndex, layout, pageSize());
    if (target !== null) {
      moveFocus(target, moveMode(event));
      event.preventDefault();
      return;
    }
    switch (event.key) {
      case " ":
        toggle(activeIndex);
        break;
      case "Enter": {
        const entry = entries[activeIndex];
        if (entry && !entry.disabled) onOpen(entry);
        break;
      }
      case "Escape":
        if (selection.size === 0) return;
        onSelectionChange(new Set());
        break;
      case "F2":
      case "Delete": {
        // El elemento que recibe la tecla (aunque el estado del foco aún no se haya actualizado).
        const entry = entries[Number(event.target.dataset.index)];
        if (!onKeyCommand || !entry) return;
        // Mantener pulsada Supr no va eliminando los siguientes.
        if (!event.repeat) onKeyCommand(event.key === "F2" ? "rename" : "delete", entry);
        break;
      }
      case "a":
      case "A":
        if (!(event.ctrlKey || event.metaKey)) return;
        selectAll();
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  // Pulsación larga (móvil): un temporizador por gesto; se cancela al soltar,
  // al cancelar el puntero o al desplazar el dedo.
  const press = useRef<{ timer: number; x: number; y: number } | null>(null);
  const suppressClick = useRef(false);

  function cancelPress() {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
  }

  function onPointerDown(event: PointerEvent<HTMLElement>, index: number) {
    if (!compact || event.button > 0) return;
    cancelPress();
    const timer = window.setTimeout(() => {
      suppressClick.current = true;
      press.current = null;
      setFocusIndex(index);
      toggle(index);
    }, LONG_PRESS_MS);
    press.current = { timer, x: event.clientX, y: event.clientY };
  }

  function onPointerMove(event: PointerEvent<HTMLElement>) {
    const current = press.current;
    if (!current) return;
    if (
      Math.abs(event.clientX - current.x) > LONG_PRESS_TOLERANCE ||
      Math.abs(event.clientY - current.y) > LONG_PRESS_TOLERANCE
    ) {
      cancelPress();
    }
  }

  useEffect(() => cancelPress, []);

  const clicks = useStrayClicks();

  /** Abre con un clic; la selección que hubiera no cambia. */
  function openClicked(entry: Entry) {
    clicks.done();
    onOpen(entry);
  }

  function onRowClick(event: MouseEvent<HTMLElement>, index: number) {
    const entry = entries[index];
    if (!entry) return;
    const stray = clicks.click(event.detail, entry.path);
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    if (stray) return;
    setFocusIndex(index);
    if (entry.disabled) return;
    if (event.shiftKey) {
      selectRange(index, event.ctrlKey || event.metaKey);
    } else if (event.ctrlKey || event.metaKey) {
      toggle(index);
    } else if (compact) {
      // En móvil, un toque abre; con una selección en curso, alterna.
      if (selection.size > 0) toggle(index);
      else openClicked(entry);
    } else if ((event.target as Element).closest("[data-entry-name]")) {
      openClicked(entry);
    } else {
      selectOnly(index);
    }
  }

  /** Propiedades comunes de una tarjeta o de una fila. */
  function rowProps(index: number, entry: Entry) {
    return {
      role: "row",
      "data-index": index,
      "data-active": index === activeIndex || undefined,
      "aria-selected": entry.disabled ? undefined : selection.has(entry.path),
      "aria-disabled": entry.disabled || undefined,
      "aria-describedby": entry.disabled ? disabledHintId : undefined,
      title: entry.disabled ? "Enlace no disponible" : undefined,
      tabIndex: index === activeCard || index === activeRow ? 0 : -1,
      onFocus: () => {
        if (index !== activeIndex) setFocusIndex(index);
      },
      onClick: (event: MouseEvent<HTMLElement>) => onRowClick(event, index),
      onDoubleClick: () => {
        if (!clicks.doubleClick() && !compact && !entry.disabled) onOpen(entry);
      },
      onPointerDown: (event: PointerEvent<HTMLElement>) => onPointerDown(event, index),
      onPointerMove,
      onPointerUp: cancelPress,
      onPointerCancel: cancelPress,
      onPointerLeave: cancelPress,
      onContextMenu: (event: MouseEvent<HTMLElement>) => {
        // Móvil: la pulsación larga no debe sacar el menú del sistema.
        if (compact) {
          event.preventDefault();
          return;
        }
        // Desde el teclado algunos navegadores dan coordenadas fuera del
        // elemento: entonces se abre debajo.
        const rect = event.currentTarget.getBoundingClientRect();
        const { clientX: x, clientY: y } = event;
        const inside = x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
        if (openContextMenu(index, event.currentTarget, inside ? { x, y } : undefined)) {
          event.preventDefault();
        }
      },
    };
  }

  return {
    activeCard,
    activeRow,
    focusIndex,
    settleFocus,
    setFocusIndex,
    toggle,
    selectRange,
    onKeyDown,
    rowProps,
  };
}

export type EntryList = ReturnType<typeof useEntryList>;
