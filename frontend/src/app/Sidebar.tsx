import { useQuery } from "@tanstack/react-query";
import { ArrowUpDown, Folder, House, Lock, Trash2, UserRound, Users, type LucideIcon } from "lucide-react";
import { useId, type ReactNode } from "react";
import { Link, NavLink, useMatch } from "react-router";
import { useCurrentUser } from "@/features/auth/session";
import { useMobileNavigation } from "@/features/explorer/hooks";
import { explorerHref } from "@/features/explorer/paths";
import { summarize } from "@/features/transfers/state";
import { useUploads } from "@/features/transfers/UploadsProvider";
import { trashShares } from "@/features/trash/access";
import { api } from "@/lib/api";

const ITEM =
  "flex min-h-10 w-full items-center gap-2 whitespace-nowrap rounded-sm px-3 text-left text-sm font-medium text-fg hover:bg-selection aria-[current=page]:bg-selection aria-[current=page]:text-accent";

// Franja móvil: iconos de 44 × 44 px; el activo (cualquier `aria-current`) es una
// píldora con su texto al lado (ADR 0027 §64).
const MOBILE_ITEM =
  "relative flex min-h-11 min-w-11 items-center justify-center gap-2 whitespace-nowrap rounded-sm px-3 text-sm font-medium text-fg hover:bg-selection [&[aria-current]]:bg-selection [&[aria-current]]:text-accent";

/**
 * Menú principal (UI_SPECIFICATION, ADR 0027 §8). En escritorio, columna con
 * Inicio, las carpetas autorizadas, Transferencias, Papelera, Usuarios (admin)
 * y Mi cuenta. En móvil (por debajo de `md`), una franja de una fila con solo
 * las secciones como iconos y sin las carpetas, que ya están en el mosaico del
 * Inicio (§64, sustituye la franja desplazable con degradado de §43).
 * «Papelera» solo aparece si el usuario puede usar alguna (§42).
 */
export function Sidebar() {
  const me = useCurrentUser();
  const uploads = useUploads();
  // Misma consulta que Inicio y el explorador: comparten caché.
  const shares = useQuery({ queryKey: ["shares"], queryFn: api.shares });
  const mobile = useMobileNavigation();
  const active = summarize(uploads.state.items).active;
  const list = shares.data?.shares ?? [];
  // Oculta hasta saber si hay alguna papelera (sin parpadeo para quien no la tiene).
  const hasTrash = trashShares(list).length > 0;
  const admin = me.role === "admin";

  if (mobile) {
    return (
      <MobileNav
        hasTrash={hasTrash}
        admin={admin}
        active={active}
        onTransfers={uploads.showPanel}
      />
    );
  }
  return (
    <DesktopNav
      shares={list}
      hasTrash={hasTrash}
      admin={admin}
      active={active}
      onTransfers={uploads.showPanel}
    />
  );
}

interface NavProps {
  hasTrash: boolean;
  admin: boolean;
  /** Subidas en curso (contador de Transferencias). */
  active: number;
  onTransfers: () => void;
}

function DesktopNav({
  shares,
  hasTrash,
  admin,
  active,
  onTransfers,
}: NavProps & { shares: { id: string; name: string; read_only: boolean }[] }) {
  const sharesLabelId = useId();
  return (
    <nav
      aria-label="Principal"
      className="flex w-sidebar shrink-0 flex-col border-r border-line bg-sidebar p-3"
    >
      <ul className="flex flex-col gap-1">
        <li>
          <NavLink to="/" end className={ITEM}>
            <Icon>
              <House className="size-4" />
            </Icon>
            Inicio
          </NavLink>
        </li>
        {shares.length > 0 && (
          <li className="my-2 flex flex-col gap-1">
            <span
              id={sharesLabelId}
              className="px-3 pt-1 text-xs font-semibold tracking-wide text-muted uppercase"
            >
              Carpetas
            </span>
            <ul aria-labelledby={sharesLabelId} className="flex flex-col gap-1">
              {shares.map((share) => (
                <li key={share.id} className="min-w-0">
                  <NavLink to={explorerHref(share.id)} className={ITEM} title={share.name}>
                    <Icon>
                      <Folder className="size-4" />
                    </Icon>
                    <span className="flex-1 truncate">{share.name}</span>
                    {share.read_only && (
                      <>
                        <Lock aria-hidden="true" className="size-3.5 shrink-0 text-muted" />
                        <span className="sr-only"> (solo lectura)</span>
                      </>
                    )}
                  </NavLink>
                </li>
              ))}
            </ul>
          </li>
        )}
        <li>
          {/* No es una página: abre y despliega el panel de subidas (ADR 0027 §8). */}
          <button type="button" onClick={onTransfers} className={ITEM}>
            <Icon>
              <ArrowUpDown className="size-4" />
            </Icon>
            <span className="flex-1">Transferencias</span>
            <ActiveUploads count={active} />
          </button>
        </li>
        {hasTrash && (
          <li>
            <NavLink to="/papelera" className={ITEM}>
              <Icon>
                <Trash2 className="size-4" />
              </Icon>
              Papelera
            </NavLink>
          </li>
        )}
        {admin && (
          <li>
            <NavLink to="/admin/usuarios" className={ITEM}>
              <Icon>
                <Users className="size-4" />
              </Icon>
              Usuarios
            </NavLink>
          </li>
        )}
        <li>
          <NavLink to="/cuenta" className={ITEM}>
            <Icon>
              <UserRound className="size-4" />
            </Icon>
            Mi cuenta
          </NavLink>
        </li>
      </ul>
    </nav>
  );
}

/**
 * Franja móvil: una fila de iconos repartidos a lo ancho (cabe a 360 px con la
 * Papelera, Usuarios y el texto del activo). Cada uno tiene su nombre accesible
 * (texto solo para lectores de pantalla) y el activo lo muestra. Dentro de una
 * carpeta, Inicio queda marcado (`aria-current="true"`, no `page`): las
 * carpetas cuelgan de él y la franja indica en qué sección se está; la carpeta
 * concreta la dicen las migas y el título.
 */
function MobileNav({ hasTrash, admin, active, onTransfers }: NavProps) {
  const inShare = useMatch("/s/:shareId/*") !== null;
  return (
    // `relative`: los textos sr-only (position: absolute) quedan dentro de la franja.
    <nav aria-label="Principal" className="relative shrink-0 border-b border-line bg-sidebar px-2 py-1">
      <ul className="flex items-center justify-around gap-1">
        <li>
          <MobileLink to="/" end icon={House} label="Inicio" section={inShare} />
        </li>
        <li>
          <button type="button" onClick={onTransfers} className={MOBILE_ITEM}>
            <ArrowUpDown aria-hidden="true" className="size-5 shrink-0" />
            <span className="sr-only">Transferencias</span>
            {/* Sobre la esquina del icono, sin ensanchar el botón. */}
            <ActiveUploads count={active} className="absolute top-0.5 right-0.5" />
          </button>
        </li>
        {hasTrash && (
          <li>
            <MobileLink to="/papelera" icon={Trash2} label="Papelera" />
          </li>
        )}
        {admin && (
          <li>
            <MobileLink to="/admin/usuarios" icon={Users} label="Usuarios" />
          </li>
        )}
        <li>
          <MobileLink to="/cuenta" icon={UserRound} label="Mi cuenta" />
        </li>
      </ul>
    </nav>
  );
}

/**
 * Enlace de la franja móvil. Activo (`aria-current="page"`, o `"true"` si
 * `section`: Inicio dentro de una carpeta), muestra su texto al lado del icono.
 */
function MobileLink({
  to,
  end,
  icon: IconComponent,
  label,
  section = false,
}: {
  to: string;
  end?: boolean;
  icon: LucideIcon;
  label: string;
  section?: boolean;
}) {
  const match = useMatch({ path: to, end: end ?? false });
  const current = match ? "page" : section ? "true" : undefined;
  return (
    <Link to={to} aria-current={current} className={MOBILE_ITEM}>
      <IconComponent aria-hidden="true" className="size-5 shrink-0" />
      <span className={current ? undefined : "sr-only"}>{label}</span>
    </Link>
  );
}

/** Contador de subidas en curso; «N activa(s)» para lectores de pantalla. */
function ActiveUploads({ count, className = "" }: { count: number; className?: string }) {
  if (count <= 0) return null;
  return (
    <span
      className={`inline-flex min-w-5 items-center justify-center rounded-full bg-accent px-1.5 text-xs font-semibold text-on-accent tabular-nums ${className}`}
    >
      {count}
      <span className="sr-only"> {count === 1 ? "activa" : "activas"}</span>
    </span>
  );
}

function Icon({ children }: { children: ReactNode }) {
  return (
    <span aria-hidden="true" className="inline-flex shrink-0">
      {children}
    </span>
  );
}
