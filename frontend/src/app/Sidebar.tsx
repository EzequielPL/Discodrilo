import { useQuery } from "@tanstack/react-query";
import {
  ArrowUpDown,
  Folder,
  HardDrive,
  House,
  Lock,
  PanelLeftClose,
  Search,
  Settings,
  Trash2,
  UserRound,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation, useMatch } from "react-router";
import { Brand, BrandSymbol } from "@/components/ui/Brand";
import { Button } from "@/components/ui/Button";
import { useCurrentUser } from "@/features/auth/session";
import { useMobileNavigation } from "@/features/explorer/hooks";
import { fold } from "@/features/explorer/highlight";
import { explorerHref } from "@/features/explorer/paths";
import { useFolderMenu } from "@/features/explorer/useFolderMenu";
import { canEditShare } from "@/features/shares/access";
import { summarize } from "@/features/transfers/state";
import { useUploads } from "@/features/transfers/UploadsProvider";
import { trashShares } from "@/features/trash/access";
import { NotificationsButton } from "@/features/updates/Notifications";
import { api } from "@/lib/api";
import type { Share } from "@/types/api";
import { useSidebarOpen } from "./sidebarOpen";
import { UserMenu } from "./UserMenu";

// `relative`: los textos sr-only (position: absolute) y el contador quedan dentro.
const ITEM =
  "relative flex min-h-10 w-full items-center gap-2 whitespace-nowrap rounded-sm px-3 text-left text-sm font-medium text-fg hover:bg-selection aria-[current=page]:bg-selection aria-[current=page]:text-accent";

// Franja móvil: iconos de 44 × 44 px; el activo (cualquier `aria-current`) es una
// píldora con su texto al lado (ADR 0027 §64).
const MOBILE_ITEM =
  "relative flex min-h-11 min-w-11 items-center justify-center gap-2 whitespace-nowrap rounded-sm px-3 text-sm font-medium text-fg hover:bg-selection [&[aria-current]]:bg-selection [&[aria-current]]:text-accent";

/**
 * Menú principal (UI_SPECIFICATION, ADR 0027 §8). En escritorio, columna de todo
 * el alto de la ventana, que se puede contraer a solo iconos (§87), con la marca,
 * Inicio, los discos y las carpetas autorizados (en dos grupos con el mismo desplazamiento
 * y un filtro si son muchos, §67 y ADR 0034 §11), Transferencias, Papelera, Usuarios, Notificaciones y Ajustes
 * (los tres, admin; ADR 0031) y Mi cuenta, y al pie el usuario con «Cerrar sesión» (§89).
 * En móvil (por debajo de `md`), una franja de una fila con solo las secciones
 * como iconos (Notificaciones está en la cabecera) y sin las carpetas, que ya están en el mosaico del Inicio (§64,
 * sustituye la franja desplazable con degradado de §43).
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
    return <MobileNav hasTrash={hasTrash} admin={admin} active={active} />;
  }
  return (
    <DesktopNav
      shares={list}
      loaded={shares.isSuccess}
      hasTrash={hasTrash}
      admin={admin}
      active={active}
    />
  );
}

interface NavProps {
  hasTrash: boolean;
  admin: boolean;
  /** Subidas en curso (contador de Transferencias). */
  active: number;
}

/** A partir de cuántos discos y carpetas aparece el filtro (ADR 0027 §67). */
export const FOLDER_FILTER_THRESHOLD = 8;

/**
 * Columna de escritorio. Se queda a la vista al desplazar la página y, si hay
 * muchos discos o carpetas, solo sus listas se desplazan, juntas (con un degradado abajo mientras
 * quede más): Inicio y las secciones siempre se ven (ADR 0027 §67).
 *
 * Contraída (§87) mide `rail` y deja el símbolo, que la vuelve a desplegar, y un
 * icono por elemento, en el mismo sitio que desplegada; los textos siguen para
 * lectores de pantalla y como `title`.
 */
function DesktopNav({
  shares,
  loaded,
  hasTrash,
  admin,
  active,
}: NavProps & {
  shares: Share[];
  /** La lista ya llegó (sin ella no se dice que no hay carpetas). */
  loaded: boolean;
}) {
  const [open, toggle] = useSidebarOpen();
  const folderMenu = useFolderMenu();
  const contentId = useId();
  const [filter, setFilter] = useState("");
  const filterable = shares.length > FOLDER_FILTER_THRESHOLD;
  // Contraída no se ve el filtro: se muestran todas (al desplegarla, sigue puesto).
  const needle = filterable && open ? fold(filter.trim()) : "";
  const visible = needle ? shares.filter((share) => fold(share.name).includes(needle)) : shares;
  const isDisk = (share: Share) => share.kind === "disk";
  const hasDisks = shares.some(isDisk);
  const filterLabel = hasDisks ? "Filtrar discos y carpetas" : "Filtrar carpetas";
  const groups = [
    { title: "Discos", icon: HardDrive, all: shares.filter(isDisk), shown: visible.filter(isDisk) },
    {
      title: "Carpetas",
      icon: Folder,
      all: shares.filter((share) => !isDisk(share)),
      shown: visible.filter((share) => !isDisk(share)),
    },
  ].filter(({ all }) => all.length > 0);
  const { ref: listRef, more } = useMoreBelow<HTMLDivElement>(visible.length);
  const { pathname } = useLocation();
  // Lo abierto, a la vista dentro de las listas (si quedaba abajo), también
  // al contraer o desplegar el menú.
  useEffect(() => {
    listRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView?.({ block: "nearest" });
  }, [pathname, listRef, open]);
  // El botón de contraer y el de desplegar son distintos: el foco pasa al que queda.
  const toggleRef = useRef<HTMLButtonElement>(null);
  const toggled = useRef(false);
  useEffect(() => {
    if (toggled.current) toggleRef.current?.focus();
    toggled.current = false;
  }, [open]);
  const toggleProps = {
    ref: toggleRef,
    onClick: () => {
      toggled.current = true;
      toggle();
    },
    "aria-label": "Menú lateral",
    "aria-expanded": open,
    "aria-controls": contentId,
    title: open ? "Contraer el menú lateral" : "Desplegar el menú lateral",
  };
  // Con el texto a la vista, el `title` sobra.
  const hint = (text: string) => (open ? undefined : text);
  return (
    <nav
      aria-label="Principal"
      className={`${open ? "w-sidebar" : "w-rail"} shrink-0 border-r border-line bg-sidebar transition-[width] duration-150 ease-out`}
    >
      {/* Por encima del contenido: contraída, el menú del usuario se abre sobre él. */}
      <div className="sticky top-0 z-30 flex h-dvh flex-col">
        {/* `overflow-hidden`: al desplegarse, el ancho va descubriendo los textos. */}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex h-header shrink-0 items-center">
            {open ? (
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
                className="ml-2.5 flex size-11 shrink-0 items-center justify-center rounded-md hover:bg-selection"
              >
                <BrandSymbol />
              </button>
            )}
          </div>
          {/* Si ni con la lista al mínimo cabe (ventana muy baja), se desplaza la columna. */}
          <div
            id={contentId}
            className={`flex min-h-0 flex-col gap-1 overflow-y-auto p-3 ${open ? "" : "scrollbar-none"}`}
          >
            <ul className="flex shrink-0 flex-col gap-1">
              <li>
                <NavLink to="/" end className={ITEM} title={hint("Inicio")}>
                  <Icon>
                    <House className="size-4" />
                  </Icon>
                  <ItemText open={open}>Inicio</ItemText>
                </NavLink>
              </li>
            </ul>
            {open && loaded && shares.length === 0 && (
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
              <>
                {filterable && open && (
                  <div role="search" className="relative mt-3 shrink-0 px-1">
                    <Search
                      aria-hidden="true"
                      className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted"
                    />
                    <input
                      type="search"
                      aria-label={filterLabel}
                      placeholder={filterLabel}
                      value={filter}
                      onChange={(event) => {
                        setFilter(event.target.value);
                        // Los resultados, desde el principio de la lista.
                        if (listRef.current) listRef.current.scrollTop = 0;
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Escape" && filter) {
                          event.preventDefault();
                          setFilter("");
                        }
                      }}
                      className="min-h-9 w-full rounded-sm border border-control bg-surface pl-8 pr-2 text-sm text-fg"
                    />
                  </div>
                )}
                {/* Lo único que se encoge: deja ver al menos dos elementos bajo su título
                    (con dos o menos, todos) y el resto se desplaza aquí dentro. */}
                <div className={`relative mb-2 flex flex-col ${visible.length > 2 ? "min-h-30" : "shrink-0"}`}>
                  <div
                    ref={listRef}
                    className={`flex min-h-0 flex-col overflow-y-auto ${open ? "" : "scrollbar-none"}`}
                  >
                    {groups.map(({ title, icon, shown }) => (
                      <ShareGroup
                        key={title}
                        title={title}
                        icon={icon}
                        shares={shown}
                        open={open}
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
                  {visible.length === 0 && (
                    <p role="status" className="px-3 py-2 text-sm text-muted">
                      {hasDisks ? "Ningún disco ni carpeta coincide." : "Ninguna carpeta coincide."}
                    </p>
                  )}
                </div>
              </>
            )}
            <ul className="mt-1 flex shrink-0 flex-col gap-1 border-t border-line pt-3">
              <li>
                <NavLink to="/transferencias" className={ITEM} title={hint("Transferencias")}>
                  <Icon>
                    <ArrowUpDown className="size-4" />
                  </Icon>
                  <ItemText open={open}>Transferencias</ItemText>
                  {/* Contraída, sobre la esquina del icono, como en la franja móvil. */}
                  <ActiveUploads count={active} className={open ? "" : "absolute top-0 right-0"} />
                </NavLink>
              </li>
              {hasTrash && (
                <li>
                  <NavLink to="/papelera" className={ITEM} title={hint("Papelera")}>
                    <Icon>
                      <Trash2 className="size-4" />
                    </Icon>
                    <ItemText open={open}>Papelera</ItemText>
                  </NavLink>
                </li>
              )}
              {admin && (
                <li>
                  <NavLink to="/admin/usuarios" className={ITEM} title={hint("Usuarios")}>
                    <Icon>
                      <Users className="size-4" />
                    </Icon>
                    <ItemText open={open}>Usuarios</ItemText>
                  </NavLink>
                </li>
              )}
              {admin && (
                <li>
                  <NotificationsButton variant="sidebar" open={open} className={ITEM} />
                </li>
              )}
              {admin && (
                <li>
                  <NavLink to="/admin/ajustes" className={ITEM} title={hint("Ajustes")}>
                    <Icon>
                      <Settings className="size-4" />
                    </Icon>
                    <ItemText open={open}>Ajustes</ItemText>
                  </NavLink>
                </li>
              )}
              <li>
                <NavLink to="/cuenta" className={ITEM} title={hint("Mi cuenta")}>
                  <Icon>
                    <UserRound className="size-4" />
                  </Icon>
                  <ItemText open={open}>Mi cuenta</ItemText>
                </NavLink>
              </li>
            </ul>
          </div>
        </div>
        <UserMenu open={open} />
        {folderMenu.menu}
      </div>
    </nav>
  );
}

/**
 * «Discos» o «Carpetas» del menú. Contraído, una línea del mismo alto que el título.
 * Sin resultados del filtro se oculta, sin desmontarse.
 */
function ShareGroup({
  title,
  icon: ShareIcon,
  shares,
  open,
  openMenu,
}: {
  title: string;
  icon: LucideIcon;
  shares: Share[];
  open: boolean;
  openMenu: ReturnType<typeof useFolderMenu>["openFor"];
}) {
  const labelId = useId();
  return (
    <div hidden={shares.length === 0} className="relative shrink-0">
      <span
        id={labelId}
        className={open ? "mt-3 mb-1 block px-3 pt-1 text-xs font-medium text-muted" : "sr-only"}
      >
        {title}
      </span>
      {!open && <span aria-hidden="true" className="mx-2 mt-5 mb-3.75 block h-px bg-line" />}
      <ul aria-labelledby={labelId} className="flex flex-col gap-1">
        {shares.map((share) => (
          <li key={share.id} className="min-w-0">
            <NavLink
              to={explorerHref(share.id)}
              className={ITEM}
              title={share.name}
              onContextMenu={openMenu({
                shareId: share.id,
                path: "",
                name: share.name,
                canEdit: canEditShare(share),
              })}
            >
              <Icon>
                <ShareIcon className="size-4" />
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
 * Franja móvil: una fila de iconos repartidos a lo ancho (cabe a 360 px con el
 * texto del activo; con los seis del admin no, y se oculta en pantallas estrechas). Cada uno tiene su nombre accesible
 * (texto solo para lectores de pantalla) y el activo lo muestra. Dentro de una
 * carpeta, Inicio queda marcado (`aria-current="true"`, no `page`): las
 * carpetas cuelgan de él y la franja indica en qué sección se está; la carpeta
 * concreta la dicen las migas y el título.
 */
function MobileNav({ hasTrash, admin, active }: NavProps) {
  const inShare = useMatch("/s/:shareId/*") !== null;
  const crowded = hasTrash && admin;
  return (
    // `relative`: los textos sr-only (position: absolute) quedan dentro de la franja.
    <nav aria-label="Principal" className="relative shrink-0 border-b border-line bg-sidebar px-2 py-1">
      <ul
        data-crowded={crowded || undefined}
        className="group/franja flex items-center justify-around gap-1"
      >
        <li>
          <MobileLink to="/" end icon={House} label="Inicio" section={inShare} />
        </li>
        <li>
          <MobileLink to="/transferencias" icon={ArrowUpDown} label="Transferencias">
            {/* Sobre la esquina, sin ensanchar el enlace. */}
            <ActiveUploads count={active} className="absolute top-0.5 right-0.5" />
          </MobileLink>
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
        {admin && (
          <li>
            <MobileLink to="/admin/ajustes" icon={Settings} label="Ajustes" />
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
      <IconComponent aria-hidden="true" className="size-5 shrink-0" />
      <span className={current ? "max-[26rem]:group-data-crowded/franja:sr-only" : "sr-only"}>{label}</span>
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
