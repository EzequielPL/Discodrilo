import { useQuery } from "@tanstack/react-query";
import { ArrowUpDown, Folder, House, Lock, Trash2, UserRound, Users } from "lucide-react";
import { useId, type ReactNode } from "react";
import { NavLink } from "react-router";
import { useCurrentUser } from "@/features/auth/session";
import { explorerHref } from "@/features/explorer/paths";
import { summarize } from "@/features/transfers/state";
import { useUploads } from "@/features/transfers/UploadsProvider";
import { api } from "@/lib/api";

const ITEM =
  "flex min-h-10 w-full items-center gap-2 whitespace-nowrap rounded-sm px-3 text-left text-sm font-medium text-fg hover:bg-selection aria-[current=page]:bg-selection aria-[current=page]:text-accent";

/**
 * Menú lateral (UI_SPECIFICATION, ADR 0027 §8): Inicio, las carpetas
 * autorizadas, Transferencias, Papelera, Usuarios (admin) y Mi cuenta. En
 * escritorio es una columna; en móvil, una franja desplazable bajo la cabecera.
 */
export function Sidebar() {
  const me = useCurrentUser();
  const uploads = useUploads();
  // Misma consulta que Inicio y el explorador: comparten caché.
  const shares = useQuery({ queryKey: ["shares"], queryFn: api.shares });
  const sharesLabelId = useId();
  const active = summarize(uploads.state.items).active;
  const list = shares.data?.shares ?? [];

  return (
    // `relative`: los textos sr-only (position: absolute) de la franja móvil quedan
    // recortados por su overflow; si no, ensanchan la página en el teléfono.
    <nav
      aria-label="Principal"
      className="relative shrink-0 overflow-x-auto border-b border-line bg-sidebar p-2 md:w-sidebar md:overflow-x-visible md:border-r md:border-b-0 md:p-3"
    >
      <ul className="flex gap-1 md:flex-col">
        <li>
          <NavLink to="/" end className={ITEM}>
            <Icon>
              <House className="size-4" />
            </Icon>
            Inicio
          </NavLink>
        </li>
        {list.length > 0 && (
          <li className="flex gap-1 md:my-2 md:flex-col">
            <span
              id={sharesLabelId}
              className="sr-only md:not-sr-only md:px-3 md:pt-1 md:text-xs md:font-semibold md:uppercase md:tracking-wide md:text-muted"
            >
              Carpetas
            </span>
            <ul aria-labelledby={sharesLabelId} className="flex gap-1 md:flex-col">
              {list.map((share) => (
                <li key={share.id} className="min-w-0">
                  <NavLink to={explorerHref(share.id)} className={ITEM} title={share.name}>
                    <Icon>
                      <Folder className="size-4" />
                    </Icon>
                    <span className="max-w-40 truncate md:max-w-none md:flex-1">{share.name}</span>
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
          <button type="button" onClick={uploads.showPanel} className={ITEM}>
            <Icon>
              <ArrowUpDown className="size-4" />
            </Icon>
            <span className="md:flex-1">Transferencias</span>
            {active > 0 && (
              <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-accent px-1.5 text-xs font-semibold text-on-accent tabular-nums">
                {active}
                <span className="sr-only"> {active === 1 ? "activa" : "activas"}</span>
              </span>
            )}
          </button>
        </li>
        <li>
          <NavLink to="/papelera" className={ITEM}>
            <Icon>
              <Trash2 className="size-4" />
            </Icon>
            Papelera
          </NavLink>
        </li>
        {me.role === "admin" && (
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

function Icon({ children }: { children: ReactNode }) {
  return (
    <span aria-hidden="true" className="inline-flex shrink-0">
      {children}
    </span>
  );
}
