import { ChevronsUpDown, LogOut, UserRound, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { Link, useMatch } from "react-router";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useMenuButton } from "@/components/ui/menu";
import { useUnsavedTexts } from "@/components/ui/UnsavedChanges";
import { useCurrentUser } from "@/features/auth/session";
import { useUploads } from "@/features/transfers/UploadsProvider";
import { useLogout } from "./useLogout";

type Props =
  /** Al pie del menú lateral; `open`: desplegado, con el nombre y el rol. */
  | { variant: "sidebar"; open: boolean }
  /** Solo la inicial, en la cabecera de móvil. */
  | { variant: "header" };

/**
 * Usuario (ADR 0027 §89 y §115): un botón con su inicial que abre un menú con «Mi
 * cuenta» y «Cerrar sesión». En el menú lateral se abre encima si está desplegado y a la
 * derecha si está contraído; en la cabecera de móvil, debajo. Donde el botón no dice
 * de quién es la sesión, lo dice el menú. Con cambios sin guardar o subidas sin terminar,
 * cerrar la sesión pregunta antes (§118 y §144).
 */
export function UserMenu(props: Props) {
  const me = useCurrentUser();
  const { open: menuOpen, close, buttonRef, menuRef, buttonProps, menuProps } = useMenuButton();
  const logout = useLogout();
  const unsaved = useUnsavedTexts();
  const uploading = useUploads().state.items.some((item) => item.status !== "completed");
  // Lo que había al preguntar: al confirmar, las subidas se cancelan con el diálogo abierto.
  const [asking, setAsking] = useState<Losses | null>(null);
  const onAccount = useMatch("/cuenta") !== null;
  const role = me.role === "admin" ? "Administrador" : null;
  const header = props.variant === "header";
  const named = props.variant === "sidebar" && props.open;

  return (
    <div className={header ? "relative shrink-0" : named ? "min-w-0 flex-1" : undefined}>
      <button
        ref={buttonRef}
        type="button"
        {...buttonProps}
        title={me.username}
        // «Mi cuenta» está dentro: marcado como los demás elementos del menú.
        data-current={onAccount || undefined}
        className={
          header
            ? "flex size-11 items-center justify-center rounded-full"
            : // Mismo sitio para la inicial desplegado y contraído: centrada bajo el símbolo.
              "relative flex min-h-12 w-full items-center gap-2.5 overflow-hidden rounded-sm px-2 text-left hover:bg-selection aria-expanded:bg-selection data-current:bg-selection"
        }
      >
        <span className="sr-only">{`Usuario: ${me.username}${role ? `, ${role}` : ""}`}</span>
        <span
          aria-hidden="true"
          className={`inline-flex size-8 shrink-0 items-center justify-center rounded-full border bg-surface text-sm font-semibold ${
            onAccount ? "border-accent text-accent" : "border-control text-fg"
          }`}
        >
          {me.username.charAt(0).toUpperCase()}
        </span>
        {named && (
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
          {...menuProps}
          aria-label={`Usuario: ${me.username}`}
          className={`absolute z-30 flex flex-col rounded-lg border border-line bg-surface p-1 text-sm shadow-lg transition-[opacity,scale] duration-150 ease-out starting:scale-95 starting:opacity-0 ${
            header
              ? "top-full right-0 mt-1 w-56 origin-top-right"
              : named
                ? "inset-x-2 bottom-full mb-1 origin-bottom-left"
                : "bottom-2 left-full ml-1 w-56 origin-bottom-left"
          }`}
        >
          {/* Desplegado ya se lee en el propio botón. */}
          {!named && (
            <>
              <div aria-hidden="true" className="px-3 pt-1.5 pb-1">
                <p className="font-medium break-all text-fg">{me.username}</p>
                {role && <p className="text-xs text-muted">{role}</p>}
              </div>
              <div role="separator" className="mx-2 my-1 h-px bg-line" />
            </>
          )}
          <Link
            to="/cuenta"
            role="menuitem"
            tabIndex={-1}
            aria-current={onAccount ? "page" : undefined}
            onClick={close}
            className={ITEM}
          >
            <ItemIcon icon={UserRound} />
            Mi cuenta
          </Link>
          <LogoutItem
            pending={logout.isPending}
            onClick={() => {
              if (unsaved.length === 0 && !uploading) return logout.mutate();
              close();
              setAsking({ unsaved, uploading });
            }}
          />
        </div>
      )}
      {asking && (
        <LogoutDialog
          losses={asking}
          pending={logout.isPending}
          onConfirm={() => logout.mutate()}
          onCancel={() => {
            if (!logout.isPending) setAsking(null);
          }}
        />
      )}
    </div>
  );
}

/** Lo que se pierde al cerrar la sesión. */
interface Losses {
  unsaved: string[];
  uploading: boolean;
}

function LogoutDialog({
  losses: { unsaved, uploading },
  ...props
}: {
  losses: Losses;
  pending: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const changes = unsaved.length > 0;
  let confirmLabel = "Cerrar sesión";
  if (uploading) confirmLabel = changes ? "Descartar todo y salir" : "Cancelar subidas y salir";
  return (
    <ConfirmDialog
      title={changes ? "¿Cerrar sesión sin guardar?" : "¿Cerrar sesión?"}
      confirmLabel={confirmLabel}
      cancelLabel="Seguir aquí"
      {...props}
    >
      {changes && <p>{unsaved.join(" ")} Si cierras la sesión ahora, se perderán.</p>}
      {uploading && (
        <p className={changes ? "mt-2" : undefined}>
          Hay subidas sin terminar. Se cancelarán y se perderá lo ya subido. Los archivos de tu
          dispositivo no se tocan.
        </p>
      )}
    </ConfirmDialog>
  );
}

// Como las opciones del menú contextual (§80); en móvil, de 44 px.
const ITEM =
  "group flex min-h-11 items-center gap-3 rounded-sm px-3 text-left text-fg outline-offset-[-2px] hover:bg-selection focus-visible:bg-selection aria-disabled:opacity-60 md:min-h-9";

function ItemIcon({ icon: IconComponent }: { icon: LucideIcon }) {
  return (
    <IconComponent
      aria-hidden="true"
      className="size-4 shrink-0 text-muted group-hover:text-fg group-focus-visible:text-fg"
    />
  );
}

function LogoutItem({ pending, onClick }: { pending: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      // `aria-disabled` y no `disabled`: mientras sale conserva el foco.
      aria-disabled={pending || undefined}
      aria-busy={pending || undefined}
      onClick={() => {
        if (!pending) onClick();
      }}
      className={ITEM}
    >
      <ItemIcon icon={LogOut} />
      {pending ? "Saliendo…" : "Cerrar sesión"}
    </button>
  );
}
