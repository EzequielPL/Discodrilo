import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

const ITEMS = '[role^="menuitem"]';

/**
 * Teclado común de los menús: flechas (con vuelta), Inicio y Fin mueven el foco entre
 * las opciones; Escape y Tab cierran.
 */
export function menuKeyDown(event: KeyboardEvent<HTMLElement>, onClose: () => void) {
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>(ITEMS)];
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

/** Pone el foco en la opción marcada del menú o, si no hay, en la primera. */
export function focusMenu(menu: HTMLElement | null) {
  const item =
    menu?.querySelector<HTMLElement>('[aria-checked="true"]') ??
    menu?.querySelector<HTMLElement>(ITEMS);
  item?.focus();
}

/**
 * Botón que abre un menú: con un clic o las flechas. Se cierra con Escape o Tab, que
 * devuelven el foco al botón, y con un clic fuera.
 */
export function useMenuButton() {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    focusMenu(menuRef.current);
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (!menuRef.current?.contains(target) && !buttonRef.current?.contains(target)) {
        setOpen(false);
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  function close() {
    setOpen(false);
    buttonRef.current?.focus();
  }

  return {
    open,
    close,
    buttonRef,
    menuRef,
    buttonProps: {
      "aria-haspopup": "menu" as const,
      "aria-expanded": open,
      "aria-controls": open ? menuId : undefined,
      onClick: () => setOpen((value) => !value),
      onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          setOpen(true);
        }
      },
    },
    menuProps: {
      id: menuId,
      role: "menu",
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => menuKeyDown(event, close),
    },
  };
}
