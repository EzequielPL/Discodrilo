import { useQuery } from "@tanstack/react-query";
import {
  ArrowUpDown,
  ChevronDown,
  House,
  Lock,
  PanelLeftClose,
  Settings,
  Trash2,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Link, NavLink, useLocation, useMatch } from "react-router";
import { Brand, BrandSymbol } from "@/components/ui/Brand";
import { Button } from "@/components/ui/Button";
import { useCurrentUser } from "@/features/auth/session";
import { useMobileNavigation } from "@/features/explorer/hooks";
import { explorerHref } from "@/features/explorer/paths";
import { useFolderMenu } from "@/features/explorer/useFolderMenu";
import { canEditShare } from "@/features/shares/access";
import { ShareIcon } from "@/features/shares/ShareIcon";
import { summarize } from "@/features/transfers/state";
import { useHasTransfers } from "@/features/transfers/useHasTransfers";
import { useUploads } from "@/features/transfers/UploadsProvider";
import { trashShares } from "@/features/trash/access";
import { NotificationsButton } from "@/features/updates/Notifications";
import { api } from "@/lib/api";
import type { Share } from "@/types/api";
import { useFoldedGroups, useSidebarOpen } from "./sidebarOpen";
import { UserMenu } from "./UserMenu";

// `relative`: los textos sr-only (position: absolute) y el contador quedan dentro.
// El foco, por dentro: la columna recorta lo que se sale (ADR 0027 §133).
const ITEM_BASE =
  "relative flex w-full items-center gap-2 whitespace-nowrap rounded-sm px-3 text-left text-sm font-medium text-fg -outline-offset-2 hover:bg-selection aria-[current=page]:bg-selection aria-[current=page]:text-accent";
const ITEM = `${ITEM_BASE} min-h-10`;
// Discos y carpetas, más juntos: suelen ser los más numerosos (ADR 0027 §122). Al traer a
// la vista el abierto, queda por encima del degradado (`scroll-mb-8`, su alto).
const SHARE_ITEM = `group ${ITEM_BASE} min-h-9 scroll-mb-8`;

// Barra móvil: icono con su nombre debajo; el activo (cualquier `aria-current`) lleva
// el icono en una píldora verde (ADR 0027 §114).
const MOBILE_ITEM =
  "group relative flex min-h-11 min-w-13 flex-col items-center justify-center gap-0.5 whitespace-nowrap rounded-sm text-[0.6875rem] leading-4 font-medium text-muted [&[aria-current]]:font-semibold [&[aria-current]]:text-accent";

/**
 * Menú principal (UI_SPECIFICATION, ADR 0027 §8). En escritorio, columna de todo
 * el alto de la ventana, que se puede contraer a solo iconos (§87), con la marca,
 * Inicio, los discos y las carpetas autorizados (en dos grupos que se pliegan y comparten
 * desplazamiento, §67, §122 y ADR 0034 §11), Transferencias, Papelera, Usuarios y Ajustes
 * (los dos, admin), y al pie el usuario, con «Mi cuenta» y «Cerrar sesión» (§89), y las
 * notificaciones (§115; ADR 0031). En móvil (por debajo de `md`), una barra al pie con
 * solo las secciones (§114): las carpetas ya están en el Inicio, y el usuario y las
 * notificaciones, en la cabecera.
 * «Papelera» solo aparece si el usuario puede usar alguna (§42), y «Transferencias», si
 * puede subir a alguna carpeta o ha subido algo (§149).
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
  const hasTransfers = useHasTransfers(admin, shares.data?.shares);

  if (mobile) {
    return (
      <MobileNav hasTransfers={hasTransfers} hasTrash={hasTrash} admin={admin} active={active} />
    );
  }
  return (
    <DesktopNav
      shares={list}
      loaded={shares.isSuccess}
      hasTransfers={hasTransfers}
      hasTrash={hasTrash}
      admin={admin}
      active={active}
    />
  );
}

interface NavProps {
  hasTransfers: boolean;
  hasTrash: boolean;
  admin: boolean;
  /** Subidas en curso (contador de Transferencias). */
  active: number;
}

/**
 * Columna de escritorio. Se queda a la vista al desplazar la página y, si hay
 * muchos discos o carpetas, solo sus listas se desplazan, juntas (con un degradado abajo mientras
 * quede más): Inicio y las secciones siempre se ven (ADR 0027 §67).
 *
 * Contraída (§87) mide `rail` y deja el símbolo, que la vuelve a desplegar, y un
 * icono por elemento, en el mismo sitio que desplegada; los textos siguen para
 * lectores de pantalla y como `title`.
 *
 * Mientras cambia de ancho (§161), el contenido es el de desplegada y ya mide lo que
 * medirá: la columna solo lo descubre o lo tapa, sin recolocar nada.
 */
function DesktopNav({
  shares,
  loaded,
  hasTransfers,
  hasTrash,
  admin,
  active,
}: NavProps & {
  shares: Share[];
  /** La lista ya llegó (sin ella no se dice que no hay carpetas). */
  loaded: boolean;
}) {
  const [open, toggle] = useSidebarOpen();
  const navRef = useRef<HTMLElement>(null);
  const [moving, startMoving] = useWidthTransition(navRef, open);
  const full = open || moving;
  const folderMenu = useFolderMenu();
  const contentId = useId();
  const [folded, toggleFolded] = useFoldedGroups();
  const currentShare = useMatch("/s/:shareId/*")?.params.shareId;
  const isDisk = (share: Share) => share.kind === "disk";
  const present = [
    { id: "discos", title: "Discos", shares: shares.filter(isDisk) },
    {
      id: "carpetas",
      title: "Carpetas",
      shares: shares.filter((share) => !isDisk(share)),
    },
  ].filter((group) => group.shares.length > 0);
  // Solo se pliegan si hay de los dos. Contraída no hay títulos que pulsar: se muestran
  // todos (al desplegarla, siguen como estaban).
  const foldable = full && present.length > 1;
  const groups = present.map((group) => {
    const expanded = !foldable || !folded.includes(group.id);
    // Plegado, lo abierto sigue a la vista.
    const shown = expanded ? group.shares : group.shares.filter(({ id }) => id === currentShare);
    return { ...group, expanded, shown };
  });
  const rows = groups.reduce((total, { shown }) => total + shown.length, 0);
  const { ref: listRef, more } = useMoreBelow<HTMLDivElement>(rows);
  const { pathname } = useLocation();
  // Lo abierto, a la vista dentro de las listas (si quedaba abajo): al llegar la lista,
  // al cambiar de página y al contraer o desplegar el menú.
  useEffect(() => {
    listRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView?.({ block: "nearest" });
  }, [pathname, listRef, full, loaded]);
  // El botón de contraer y el de desplegar son distintos: el foco pasa al que queda. Sin
  // desplazar: el de contraer aún está tapado y el navegador movería la columna para verlo.
  const toggleRef = useRef<HTMLButtonElement>(null);
  const toggled = useRef(false);
  useEffect(() => {
    if (toggled.current) toggleRef.current?.focus({ preventScroll: true });
    toggled.current = false;
  }, [full]);
  const toggleProps = {
    ref: toggleRef,
    onClick: () => {
      toggled.current = true;
      startMoving();
      toggle();
    },
    "aria-label": "Menú lateral",
    "aria-expanded": open,
    "aria-controls": contentId,
    title: open ? "Contraer el menú lateral" : "Desplegar el menú lateral",
  };
  const user = <UserMenu key="usuario" variant="sidebar" open={full} />;
  const bell = <NotificationsButton key="notificaciones" variant="sidebar" />;
  // Con el texto a la vista, el `title` sobra.
  const hint = (text: string) => (full ? undefined : text);
  return (
    <nav
      ref={navRef}
      aria-label="Principal"
      className={`${open ? "w-sidebar" : "w-rail"} ${moving ? "overflow-x-clip" : ""} shrink-0 border-r border-line bg-sidebar transition-[width] duration-150 ease-out`}
    >
      {/* Por encima del contenido: contraída, el menú del usuario se abre sobre él. */}
      <div
        className={`sticky top-0 z-30 flex h-dvh flex-col ${moving ? "w-[calc(var(--spacing-sidebar)-1px)]" : ""}`}
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex h-header shrink-0 items-center">
            {full ? (
              <>
                <span className="pl-4">
                  <Brand />
                </span>
                <Button {...toggleProps} variant="ghost" className="mr-3 ml-auto size-10 shrink-0 px-0!">
                  <PanelLeftClose aria-hidden="true" className="size-5" />
                </Button>
              </>
            ) : (
              // Más ancho que el símbolo, que así queda donde estaba.
              <button
                {...toggleProps}
                type="button"
                className="ml-2.5 flex size-11 shrink-0 items-center justify-center rounded-sm hover:bg-selection"
              >
                <BrandSymbol />
              </button>
            )}
          </div>
          {/* Si ni con la lista al mínimo cabe (ventana muy baja), se desplaza la columna. */}
          <div
            id={contentId}
            className={`flex min-h-0 flex-col gap-1 overflow-y-auto p-3 ${full ? "scrollbar-quiet" : "scrollbar-none"}`}
          >
            <ul className="flex shrink-0 flex-col gap-1">
              <li>
                <NavLink to="/" end className={ITEM} title={hint("Inicio")}>
                  <Icon>
                    <House className="size-4" />
                  </Icon>
                  <ItemText open={full}>Inicio</ItemText>
                </NavLink>
              </li>
            </ul>
            {full && loaded && shares.length === 0 && (
              // Mismos casos que el Inicio vacío (§7): sin carpetas añadidas (admin) o sin acceso.
              <div className="mt-2 mb-2 flex shrink-0 flex-col gap-1">
                <span className="px-3 pt-1 text-xs font-medium text-muted">
                  Carpetas
                </span>
                <p className="px-3 py-1 text-sm text-muted">
                  {admin ? "Todavía no has añadido carpetas." : "Todavía no tienes acceso a ninguna carpeta."}
                </p>
              </div>
            )}
            {shares.length > 0 && (
              // Lo único que se encoge: deja ver al menos dos elementos bajo su título
              // (con dos o menos, todos) y el resto se desplaza aquí dentro.
              <div className={`relative mb-2 flex flex-col ${rows > 2 ? "min-h-30" : "shrink-0"}`}>
                <div
                  ref={listRef}
                  className={`flex min-h-0 flex-col overflow-y-auto ${full ? "scrollbar-quiet scrollbar-in-gutter" : "scrollbar-none"}`}
                >
                  {groups.map((group) => (
                    <ShareGroup
                      key={group.id}
                      title={group.title}
                      count={group.shares.length}
                      shares={group.shown}
                      open={full}
                      expanded={group.expanded}
                      onToggle={foldable ? () => toggleFolded(group.id) : undefined}
                      openMenu={folderMenu.openFor}
                    />
                  ))}
                </div>
                {more && (
                  <span
                    aria-hidden="true"
                    data-testid="carpetas-degradado"
                    className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-linear-to-t from-sidebar"
                  />
                )}
              </div>
            )}
            <ul className="mt-1 flex shrink-0 flex-col gap-1 border-t border-line pt-3">
              {hasTransfers && (
                <li>
                  <NavLink to="/transferencias" className={ITEM} title={hint("Transferencias")}>
                    <Icon>
                      <ArrowUpDown className="size-4" />
                    </Icon>
                    <ItemText open={full}>Transferencias</ItemText>
                    {/* Contraída, sobre la esquina del icono, como en la barra móvil. */}
                    <ActiveUploads count={active} className={full ? "" : "absolute top-0 right-0"} />
                  </NavLink>
                </li>
              )}
              {hasTrash && (
                <li>
                  <NavLink to="/papelera" className={ITEM} title={hint("Papelera")}>
                    <Icon>
                      <Trash2 className="size-4" />
                    </Icon>
                    <ItemText open={full}>Papelera</ItemText>
                  </NavLink>
                </li>
              )}
              {admin && (
                <li>
                  <NavLink to="/admin/usuarios" className={ITEM} title={hint("Usuarios")}>
                    <Icon>
                      <Users className="size-4" />
                    </Icon>
                    <ItemText open={full}>Usuarios</ItemText>
                  </NavLink>
                </li>
              )}
              {admin && (
                <li>
                  <NavLink to="/admin/ajustes" className={ITEM} title={hint("Ajustes")}>
                    <Icon>
                      <Settings className="size-4" />
                    </Icon>
                    <ItemText open={full}>Ajustes</ItemText>
                  </NavLink>
                </li>
              )}
            </ul>
          </div>
        </div>
        <div
          className={`relative flex shrink-0 gap-1 border-t border-line p-2 ${full ? "items-center" : "flex-col"}`}
        >
          {/* Contraída, la campana va encima; con `key` no se desmontan al cambiar. */}
          {full ? [user, bell] : [bell, user]}
        </div>
        {folderMenu.menu}
      </div>
    </nav>
  );
}

/**
 * «Discos» o «Carpetas» del menú, con cuántos son; con `onToggle`, el título lo pliega.
 * Contraído el menú, una línea del mismo alto que el título.
 */
function ShareGroup({
  title,
  count,
  shares,
  open,
  expanded,
  onToggle,
  openMenu,
}: {
  title: string;
  /** Los del grupo, aunque esté plegado. */
  count: number;
  /** Los que se muestran. */
  shares: Share[];
  open: boolean;
  expanded: boolean;
  onToggle: (() => void) | undefined;
  openMenu: ReturnType<typeof useFolderMenu>["openFor"];
}) {
  const labelId = useId();
  const listId = useId();
  const headingClass =
    "mt-2 mb-0.5 flex min-h-8 w-full items-center gap-1.5 px-3 text-left text-xs font-medium text-muted";
  const heading = (
    <>
      <span id={labelId}>{title}</span>{" "}
      <span className="font-normal tabular-nums">{count}</span>
    </>
  );
  return (
    <div className="relative shrink-0">
      {!open && (
        <>
          <span id={labelId} className="sr-only">
            {title}
          </span>
          <span aria-hidden="true" className="mx-2 mt-6 mb-4.25 block h-px bg-line" />
        </>
      )}
      {open && !onToggle && <div className={headingClass}>{heading}</div>}
      {open && onToggle && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={onToggle}
          className={`${headingClass} rounded-sm -outline-offset-2 hover:text-fg`}
        >
          {heading}
          <ChevronDown
            aria-hidden="true"
            className={`ml-auto size-4 shrink-0 transition-transform duration-150 ease-out ${expanded ? "" : "-rotate-90"}`}
          />
        </button>
      )}
      <ul
        id={listId}
        aria-labelledby={labelId}
        hidden={shares.length === 0}
        className="flex flex-col gap-0.5"
      >
        {shares.map((share) => (
          <li key={share.id} className="min-w-0">
            <NavLink
              to={explorerHref(share.id)}
              className={SHARE_ITEM}
              title={share.name}
              onContextMenu={openMenu({
                shareId: share.id,
                path: "",
                name: share.name,
                canEdit: canEditShare(share),
              })}
            >
              <Icon>
                <ShareIcon
                  kind={share.kind}
                  className="size-4 group-aria-[current=page]:text-accent"
                />
              </Icon>
              <ItemText open={open}>{share.name}</ItemText>
              {share.read_only && (
                <>
                  {open && <Lock aria-hidden="true" className="size-3.5 shrink-0 text-muted" />}
                  <span className="sr-only"> (solo lectura)</span>
                </>
              )}
            </NavLink>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Texto de un elemento de la columna; contraída, solo para lectores de pantalla. */
function ItemText({ open, children }: { open: boolean; children: ReactNode }) {
  return <span className={open ? "min-w-0 flex-1 truncate" : "sr-only"}>{children}</span>;
}

/**
 * Si el ancho está cambiando: `start` lo marca al pulsar y dura lo que la transición de
 * `open`. Sin ella (movimiento reducido), acaba antes de pintarse.
 */
function useWidthTransition(ref: RefObject<HTMLElement | null>, open: boolean) {
  const [moving, setMoving] = useState(false);
  useLayoutEffect(() => {
    if (!moving) return;
    let current = true;
    const transitions = ref.current?.getAnimations().map(({ finished }) => finished) ?? [];
    // `allSettled`: volver a pulsar a medias cancela la anterior.
    void Promise.allSettled(transitions).then(() => {
      if (current) setMoving(false);
    });
    return () => {
      current = false;
    };
  }, [moving, open, ref]);
  // jsdom no tiene animaciones: el cambio es inmediato.
  const start = () => setMoving(typeof ref.current?.getAnimations === "function");
  return [moving, start] as const;
}

/**
 * Si al elemento le queda contenido por debajo (para el degradado). Se
 * recalcula al desplazarlo, al cambiar su tamaño y cuando cambia `count`.
 */
function useMoreBelow<T extends HTMLElement>(count: number) {
  const ref = useRef<T>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () => setMore(element.scrollTop + element.clientHeight < element.scrollHeight - 1);
    update();
    element.addEventListener("scroll", update, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(element);
    return () => {
      element.removeEventListener("scroll", update);
      observer?.disconnect();
    };
  }, [count]);
  return { ref, more };
}

/**
 * Barra móvil al pie, al alcance del pulgar (ADR 0027 §114): cada sección con su icono y
 * su nombre. Va al final de la columna del contenido, así que ocupa su sitio y no tapa
 * nada; lo que flota al pie se coloca encima con `--nav-space`, que es su alto. Dentro de
 * una carpeta, Inicio queda marcado (`aria-current="true"`, no `page`): las carpetas
 * cuelgan de él y la barra indica en qué sección se está; la carpeta concreta la dicen
 * las migas y el título.
 */
function MobileNav({ hasTransfers, hasTrash, admin, active }: NavProps) {
  const inShare = useMatch("/s/:shareId/*") !== null;
  return (
    <nav
      aria-label="Principal"
      data-mobile-nav
      className="sticky bottom-0 z-20 h-(--nav-space) shrink-0 border-t border-line bg-surface px-2"
    >
      <ul className="flex h-full items-center justify-around">
        <li>
          <MobileLink to="/" end icon={House} label="Inicio" section={inShare} />
        </li>
        {hasTransfers && (
          <li>
            <MobileLink to="/transferencias" icon={ArrowUpDown} label="Transferencias">
              {/* Sobre la esquina del icono, sin mover nada. */}
              <ActiveUploads count={active} className="absolute top-0 left-1/2 ml-0.5" />
            </MobileLink>
          </li>
        )}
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
        {admin && (
          <li>
            <MobileLink to="/admin/ajustes" icon={Settings} label="Ajustes" />
          </li>
        )}
      </ul>
    </nav>
  );
}

/**
 * Enlace de la barra móvil. Activo: `aria-current="page"`, o `"true"` si `section`
 * (Inicio dentro de una carpeta). `children`: contador sobre el icono, que se lee tras el
 * nombre.
 */
function MobileLink({
  to,
  end,
  icon: IconComponent,
  label,
  section = false,
  children,
}: {
  to: string;
  end?: boolean;
  icon: LucideIcon;
  label: string;
  section?: boolean;
  children?: ReactNode;
}) {
  const match = useMatch({ path: to, end: end ?? false });
  const current = match ? "page" : section ? "true" : undefined;
  return (
    <Link to={to} aria-current={current} className={MOBILE_ITEM}>
      <span className="relative flex h-7 w-13 items-center justify-center rounded-sm group-hover:bg-selection group-[&[aria-current]]:bg-selection">
        <IconComponent aria-hidden="true" className="size-5 shrink-0" />
      </span>
      {label}
      {children}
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
