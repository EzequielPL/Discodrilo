import { FolderOpen, FolderPlus, FolderX, Lock, TriangleAlert, Unplug } from "lucide-react";
import type { MouseEvent, ReactNode, Ref } from "react";
import { Link } from "react-router";
import { Button, buttonClass } from "@/components/ui/Button";
import { EmptyState, ErrorState } from "@/components/ui/EmptyState";
import { FolderIllustration } from "@/components/ui/FolderIllustration";
import { ServerUnreachable } from "@/components/ui/QueryState";
import { ApiError, NetworkError } from "@/lib/api";
import { explorerHref } from "./paths";

/** Esqueleto del listado mientras llega la primera página. */
export function ListingSkeleton() {
  return (
    <div className="rounded-lg border border-line bg-surface" aria-busy="true">
      <p role="status" className="sr-only">
        Cargando carpeta…
      </p>
      {Array.from({ length: 6 }, (_, index) => (
        <div
          key={index}
          aria-hidden="true"
          className="flex h-row items-center gap-3 border-b border-line px-4 last:border-b-0"
        >
          <div className="size-5 animate-pulse rounded-sm bg-selection" />
          <div className="h-3 flex-1 animate-pulse rounded-sm bg-selection" />
          <div className="hidden h-3 w-24 animate-pulse rounded-sm bg-selection sm:block" />
        </div>
      ))}
    </div>
  );
}

interface EmptyFolderProps {
  headingRef?: Ref<HTMLHeadingElement>;
  /** Con `editar` y montaje escribible se invita a añadir archivos. */
  canEdit: boolean;
  /** Móvil: no hay arrastrar y soltar, solo el botón «Subir». */
  compact: boolean;
  /** «Subir ▾» con aspecto de enlace: el mismo menú que el de la barra. */
  upload?: ReactNode;
  /** Abre el diálogo «Nueva carpeta». */
  onNewFolder?: () => void;
  /** Menú contextual de la carpeta: aquí no hay cabecera de columnas (ADR 0027 §94). */
  onContextMenu?: (event: MouseEvent<HTMLElement>) => void;
}

const EMPTY_TITLE = "Esta carpeta está vacía";

/**
 * Carpeta sin elementos; su título recibe el foco al entrar en ella. Con
 * `editar` (ADR 0027 §44): en escritorio es una zona de soltar con borde
 * discontinuo que llega al pie de la ventana, con «Subir ▾» y «Nueva carpeta»;
 * en móvil, lo mismo sin borde (no se arrastra). Sin `editar`, texto neutro.
 */
export function EmptyFolder({
  headingRef,
  canEdit,
  compact,
  upload,
  onNewFolder,
  onContextMenu,
}: EmptyFolderProps) {
  if (!canEdit) {
    return (
      <EmptyState
        icon={FolderOpen}
        title={EMPTY_TITLE}
        description="Aquí todavía no hay archivos ni carpetas."
        headingRef={headingRef}
      />
    );
  }
  return (
    <div
      data-testid="carpeta-vacia"
      onContextMenu={onContextMenu}
      className={
        compact
          ? "flex flex-col items-center px-4 py-8 text-center"
          : // Ocupa el alto que queda bajo la cabecera (el padre es flex-1 en columna).
            "flex min-h-72 flex-1 flex-col items-center justify-center rounded-lg border-2 border-dashed border-line px-6 py-10 text-center"
      }
    >
      <FolderIllustration className="mb-4 w-44 sm:w-52" />
      <h2
        ref={headingRef}
        tabIndex={headingRef ? -1 : undefined}
        className="max-w-prose break-words text-lg font-semibold"
      >
        {EMPTY_TITLE}
      </h2>
      {/* No es un párrafo: el menú «Subir» lleva bloques dentro. */}
      <div className="mt-1 max-w-prose text-sm text-muted">
        {compact ? "Usa «Subir» para añadir archivos" : <>Suelta archivos aquí o pulsa {upload}</>}
      </div>
      {onNewFolder && (
        <>
          <p className="mt-6 text-xs text-muted">Otras formas de empezar</p>
          <Button variant="secondary" className="mt-2" onClick={onNewFolder}>
            <FolderPlus aria-hidden="true" className="size-4" />
            Nueva carpeta
          </Button>
        </>
      )}
    </div>
  );
}

interface ExplorerErrorProps {
  error: unknown;
  onRetry: () => void;
  shareId: string;
  shareName: string;
  /** El share ya no está entre los del usuario: no hay raíz a la que volver. */
  shareGone: boolean;
  /** Carpeta que se intentaba listar ("" = raíz del share). */
  path: string;
}

const homeLink = (variant: "primary" | "secondary") => (
  <Link to="/" className={buttonClass(variant)}>
    Ir a Inicio
  </Link>
);

/**
 * Error al listar (§7: 404, servidor inalcanzable; también 403, 503 y 5xx),
 * con la misma maquetación que los estados vacíos y siempre una salida: la
 * raíz del share si la carpeta no existe, Inicio y, si tiene sentido, reintentar.
 */
export function ExplorerError({ error, onRetry, shareId, shareName, shareGone, path }: ExplorerErrorProps) {
  if (error instanceof NetworkError) {
    return <ServerUnreachable onRetry={onRetry} secondary={homeLink("secondary")} />;
  }

  if (error instanceof ApiError && error.status === 404) {
    // Si falta la propia raíz no hay share al que volver.
    if (shareGone || path === "") {
      return (
        <ErrorState
          tone="neutral"
          icon={FolderX}
          title="Esta carpeta compartida no existe"
          description="Puede que un administrador la haya quitado, que su disco no esté montado o que el enlace no sea correcto."
          actions={homeLink("primary")}
        />
      );
    }
    return (
      <ErrorState
        tone="neutral"
        icon={FolderX}
        title="Esta carpeta no existe"
        description="Puede que se haya movido, renombrado o eliminado."
        actions={
          <>
            <Link to={explorerHref(shareId)} className={buttonClass("primary")}>
              Ir a «{shareName}»
            </Link>
            {homeLink("secondary")}
          </>
        }
      />
    );
  }

  if (error instanceof ApiError && error.status === 403) {
    return (
      <ErrorState
        icon={Lock}
        title="Sin acceso"
        description={error.message}
        actions={homeLink("primary")}
      />
    );
  }

  const unmounted = error instanceof ApiError && error.status === 503;
  const retryable = !(error instanceof ApiError) || error.status >= 500;
  return (
    <ErrorState
      icon={unmounted ? Unplug : TriangleAlert}
      title={unmounted ? "La carpeta compartida no está montada" : "No se pudo cargar la carpeta"}
      description={error instanceof Error ? error.message : "Error inesperado."}
      actions={
        <>
          {retryable && <Button onClick={onRetry}>Reintentar</Button>}
          {homeLink(retryable ? "secondary" : "primary")}
        </>
      }
    />
  );
}
