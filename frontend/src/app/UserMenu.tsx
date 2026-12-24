import { ChevronsUpDown, LogOut } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useCurrentUser } from "@/features/auth/session";
import { menuKeyDown } from "@/features/explorer/EntryMenu";
import { useLogout } from "./useLogout";

/**
 * Usuario al pie del menú lateral (ADR 0027 §89): la inicial y, con el menú
 * desplegado (`open`), el nombre y el rol. Al pulsarlo abre un menú con «Cerrar
 * sesión»: encima si está desplegado y a la derecha si está contraído, donde
 * además dice de quién es la sesión. Se cierra con Escape, Tab o un clic fuera.
 */
export function UserMenu({ open }: { open: boolean }) {
  const me = useCurrentUser();
  const logout = useLogout();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const role = me.role === "admin" ? "Administrador" : null;

  useEffect(() => {
    if (!menuOpen) return;
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (!menuRef.current?.contains(target) && !buttonRef.current?.contains(target)) {
        setMenuOpen(false);
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [menuOpen]);

  function close() {
    setMenuOpen(false);
    buttonRef.current?.focus();
  }

  return (
    <div className="relative shrink-0 border-t border-line p-2">
      {/* Mismo sitio para la inicial desplegado y contraído: centrada bajo el símbolo. */}
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-controls={menuOpen ? menuId : undefined}
        title={me.username}
        onClick={() => setMenuOpen((value) => !value)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setMenuOpen(true);
          }
        }}
        className="relative flex min-h-12 w-full items-center gap-2.5 overflow-hidden rounded-sm px-2 text-left hover:bg-selection aria-expanded:bg-selection"
      >
        <span className="sr-only">{`Usuario: ${me.username}${role ? `, ${role}` : ""}`}</span>
        <span
          aria-hidden="true"
          className="inline-flex size-8 shrink-0 items-center justify-center rounded-full border border-control bg-surface text-sm font-semibold text-fg"
        >
          {me.username.charAt(0).toUpperCase()}
        </span>
        {open && (
          <>
            <span aria-hidden="true" className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm font-medium text-fg">{me.username}</span>
              {role && <span className="truncate text-xs text-muted">{role}</span>}
            </span>
            <ChevronsUpDown aria-hidden="true" className="size-4 shrink-0 text-muted" />
          </>
        )}
      </button>
      {menuOpen && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={`Usuario: ${me.username}`}
          onKeyDown={(event) => menuKeyDown(event, close)}
          className={`absolute flex origin-bottom-left flex-col rounded-lg border border-line bg-surface p-1 text-sm shadow-lg transition-[opacity,scale] duration-150 ease-out starting:scale-95 starting:opacity-0 ${
            open ? "inset-x-2 bottom-full mb-1" : "bottom-2 left-full ml-1 w-56"
          }`}
        >
          {/* Desplegado ya se lee en el propio botón. */}
          {!open && (
            <>
              <div aria-hidden="true" className="px-3 pt-1.5 pb-1">
                <p className="font-medium break-all text-fg">{me.username}</p>
                {role && <p className="text-xs text-muted">{role}</p>}
              </div>
              <div role="separator" className="mx-2 my-1 h-px bg-line" />
            </>
          )}
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            // `aria-disabled` y no `disabled`: mientras sale conserva el foco.
            aria-disabled={logout.isPending || undefined}
            aria-busy={logout.isPending || undefined}
            onClick={() => {
              if (!logout.isPending) logout.mutate();
            }}
            // Como las opciones del menú contextual (§80).
            className="group flex min-h-9 items-center gap-3 rounded-sm px-3 text-left text-fg outline-offset-[-2px]! hover:bg-selection focus-visible:bg-selection aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
          >
            <LogOut
              aria-hidden="true"
              className="size-4 shrink-0 text-muted group-hover:text-fg group-focus-visible:text-fg"
            />
            {logout.isPending ? "Saliendo…" : "Cerrar sesión"}
          </button>
        </div>
      )}
    </div>
  );
}
