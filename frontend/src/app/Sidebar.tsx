import { useQuery } from "@tanstack/react-query";
import { ArrowUpDown, Folder, House, Lock, Trash2, UserRound, Users } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { NavLink } from "react-router";
import { useCurrentUser } from "@/features/auth/session";
import { explorerHref } from "@/features/explorer/paths";
import { summarize } from "@/features/transfers/state";
import { useUploads } from "@/features/transfers/UploadsProvider";
import { trashShares } from "@/features/trash/access";
import { api } from "@/lib/api";

const ITEM =
  "flex min-h-11 w-full items-center gap-2 whitespace-nowrap rounded-sm px-3 text-left text-sm font-medium text-fg hover:bg-selection md:min-h-10 aria-[current=page]:bg-selection aria-[current=page]:text-accent";

/**
 * Menú lateral (UI_SPECIFICATION, ADR 0027 §8): Inicio, las carpetas
 * autorizadas, Transferencias, Papelera, Usuarios (admin) y Mi cuenta. En
 * escritorio es una columna; en móvil, una franja desplazable bajo la cabecera,
 * con un degradado en el borde por el que queda contenido (ADR 0027 §43).
 * «Papelera» solo aparece si el usuario puede usar alguna (ADR 0027 §42).
 */
export function Sidebar() {
  const me = useCurrentUser();
  const uploads = useUploads();
  // Misma consulta que Inicio y el explorador: comparten caché.
  const shares = useQuery({ queryKey: ["shares"], queryFn: api.shares });
  const sharesLabelId = useId();
  const active = summarize(uploads.state.items).active;
  const list = shares.data?.shares ?? [];
  // Oculta hasta saber si hay alguna papelera (sin parpadeo para quien no la tiene).
  const hasTrash = trashShares(list).length > 0;
  const navRef = useRef<HTMLElement>(null);
  const edges = useScrollEdges(navRef);

  return (
    <div className="relative flex shrink-0 flex-col md:w-sidebar">
      {/* `relative`: los textos sr-only (position: absolute) de la franja móvil quedan
          recortados por su overflow; si no, ensanchan la página en el teléfono. */}
      <nav
        ref={navRef}
        aria-label="Principal"
        className="relative flex-1 overflow-x-auto border-b border-line bg-sidebar p-2 md:overflow-x-visible md:border-r md:border-b-0 md:p-3"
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
      <Fade edge="start" visible={edges.start} />
      <Fade edge="end" visible={edges.end} />
    </div>
  );
}

/** Si la franja móvil tiene contenido oculto a la izquierda (`start`) o a la derecha (`end`). */
function useScrollEdges(ref: RefObject<HTMLElement | null>) {
  const [edges, setEdges] = useState({ start: false, end: false });
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () => {
      const max = element.scrollWidth - element.clientWidth;
      // 1 px de margen: el zoom deja `scrollLeft` con decimales.
      const start = element.scrollLeft > 1;
      const end = element.scrollLeft < max - 1;
      setEdges((current) =>
        current.start === start && current.end === end ? current : { start, end },
      );
    };
    update();
    element.addEventListener("scroll", update, { passive: true });
    // Cambia al girar el teléfono y cuando llegan las carpetas (crece la lista).
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(element);
    if (element.firstElementChild) observer?.observe(element.firstElementChild);
    return () => {
      element.removeEventListener("scroll", update);
      observer?.disconnect();
    };
  }, [ref]);
  return edges;
}

/**
 * Degradado decorativo hacia el fondo del menú (`sidebar`) en el borde con más
 * contenido. Solo en móvil; la opacidad se anima 150 ms (sin animación con
 * movimiento reducido, regla global de index.css). No intercepta toques.
 */
function Fade({ edge, visible }: { edge: "start" | "end"; visible: boolean }) {
  return (
    <div
      aria-hidden="true"
      data-fade={edge}
      data-visible={visible}
      className={`pointer-events-none absolute top-0 bottom-px w-10 from-sidebar to-transparent transition-opacity duration-150 md:hidden ${
        edge === "start" ? "left-0 bg-linear-to-r" : "right-0 bg-linear-to-l"
      } ${visible ? "opacity-100" : "opacity-0"}`}
    />
  );
}

function Icon({ children }: { children: ReactNode }) {
  return (
    <span aria-hidden="true" className="inline-flex shrink-0">
      {children}
    </span>
  );
}
