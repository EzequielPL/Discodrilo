import { ChevronRight, Ellipsis, House } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Link } from "react-router";
import { FileIcon } from "@/components/ui/FileIcon";
import { ShareIcon } from "@/features/shares/ShareIcon";
import type { ShareKind } from "@/types/api";
import { crumbs, explorerHref, type Crumb } from "./paths";
import { useFolderMenu } from "./useFolderMenu";

interface BreadcrumbsProps {
  shareId: string;
  shareName: string;
  /** Falta si ya no está entre las del usuario: sin icono. */
  kind: ShareKind | undefined;
  path: string;
  /** Si el menú contextual de cada miga ofrece «Nueva carpeta» (§94). */
  canEdit: boolean;
  compact: boolean;
}

/**
 * Migas de la carpeta actual. En escritorio, completas: los segmentos largos se
 * recortan y el nombre entero queda en `title`. En móvil, en una sola línea y
 * con enlaces de 44 px: `share › … › padre › actual`, donde «…» despliega los
 * niveles intermedios (el nombre completo de la carpeta actual está en el h1).
 * La flecha va detrás de cada miga: al partirse en líneas, ninguna empieza por ella.
 */
export function Breadcrumbs({
  shareId,
  shareName,
  kind,
  path,
  canEdit,
  compact,
}: BreadcrumbsProps) {
  const folderMenu = useFolderMenu();
  const items: Crumb[] = [{ name: shareName, path: "" }, ...crumbs(path)];
  const hidden = compact && items.length > 3 ? items.slice(1, -2) : [];
  const visible = hidden.length > 0 ? [items[0]!, ...items.slice(-2)] : items;
  const height = compact ? "min-h-11" : "min-h-8";
  // Móvil: tope de cada miga anterior a la actual. Con solo «share › actual» hay
  // sitio para más (con el 24 % «Documentos» se recortaba sin necesidad).
  const parentWidth = visible.length === 2 ? "max-w-[60%]" : "max-w-[24%]";

  return (
    <nav aria-label="Ruta">
      <ol className={`flex items-center gap-1 text-sm ${compact ? "flex-nowrap" : "flex-wrap"}`}>
        {/* En móvil, Inicio ya está en la franja de navegación. */}
        {!compact && (
          <li className="flex items-center gap-1">
            <Link
              to="/"
              className="inline-flex min-h-8 items-center rounded-sm px-1 text-muted hover:text-accent"
            >
              <House aria-hidden="true" className="size-4" />
              <span className="sr-only">Inicio</span>
            </Link>
            <Separator />
          </li>
        )}
        {visible.map((item, index) => {
          const last = index === visible.length - 1;
          const first = index === 0;
          return [
            index === 1 && hidden.length > 0 && (
              <li key="intermedias" className="flex shrink-0 items-center gap-1">
                <HiddenLevels shareId={shareId} items={hidden} />
                <Separator />
              </li>
            ),
            <li
              key={item.path || "/"}
              className={`flex min-w-0 items-center gap-1 ${
                compact ? (last ? "flex-1" : `${parentWidth} shrink-0`) : ""
              }`}
            >
              <Link
                to={explorerHref(shareId, item.path)}
                aria-current={last ? "page" : undefined}
                title={item.name}
                onContextMenu={folderMenu.openFor({
                  shareId,
                  path: item.path,
                  name: item.name,
                  canEdit,
                })}
                className={`inline-flex ${height} min-w-0 items-center gap-1.5 rounded-sm px-1 hover:text-accent ${
                  compact ? "max-w-full" : "max-w-48"
                } ${last ? "font-semibold text-fg" : "text-muted"}`}
              >
                {first && kind && <ShareIcon kind={kind} className="size-4" />}
                <span className="truncate">{item.name}</span>
              </Link>
              {!last && <Separator />}
            </li>,
          ];
        })}
      </ol>
      {folderMenu.menu}
    </nav>
  );
}

function Separator() {
  return <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted" />;
}

/** «…» de las migas en móvil: despliega enlaces a los niveles intermedios. */
function HiddenLevels({ shareId, items }: { shareId: string; items: Crumb[] }) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (!listRef.current?.contains(target) && !buttonRef.current?.contains(target)) {
        setOpen(false);
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "Escape" && open) {
      event.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
    }
  }

  return (
    <div className="relative" onKeyDown={onKeyDown}>
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={`Carpetas intermedias (${items.length})`}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex size-11 items-center justify-center rounded-sm text-muted hover:text-accent"
      >
        <Ellipsis aria-hidden="true" className="size-5" />
      </button>
      {open && (
        <ul
          ref={listRef}
          id={listId}
          aria-label="Carpetas intermedias"
          className="absolute left-0 top-full z-30 mt-1 flex w-64 max-w-[calc(100vw-2rem)] flex-col rounded-sm border border-line bg-surface p-1 shadow-lg"
        >
          {items.map((item) => (
            <li key={item.path}>
              <Link
                to={explorerHref(shareId, item.path)}
                onClick={() => setOpen(false)}
                className="flex min-h-11 items-center gap-2 rounded-sm px-3 text-sm text-fg hover:bg-selection"
              >
                <FileIcon name="folder" className="size-4" />
                <span className="truncate">{item.name}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
