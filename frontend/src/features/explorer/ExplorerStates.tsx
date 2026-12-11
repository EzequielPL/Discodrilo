import { FolderOpen, FolderX, Lock, TriangleAlert, Unplug } from "lucide-react";
import type { Ref } from "react";
import { Link } from "react-router";
import { Button, buttonClass } from "@/components/ui/Button";
import { EmptyState, ErrorState } from "@/components/ui/EmptyState";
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
  /** Con `editar` y montaje escribible se indica cómo añadir archivos. */
  canEdit: boolean;
  /** Móvil: no hay arrastrar y soltar, solo el botón «Subir». */
  compact: boolean;
}

/** Carpeta sin elementos; su título recibe el foco al entrar en ella. */
export function EmptyFolder({ headingRef, canEdit, compact }: EmptyFolderProps) {
  let description = "Aquí todavía no hay archivos ni carpetas.";
  if (canEdit) {
    description = compact
      ? "Usa «Subir» para añadir archivos o crear una carpeta."
      : "Arrastra archivos aquí o usa «Subir».";
  }
  return (
    <EmptyState
      icon={FolderOpen}
      title="Esta carpeta está vacía"
      description={description}
      headingRef={headingRef}
    />
  );
}

interface ExplorerErrorProps {
  error: unknown;
  onRetry: () => void;
  shareId: string;
  shareName: string;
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
export function ExplorerError({ error, onRetry, shareId, shareName, path }: ExplorerErrorProps) {
  if (error instanceof NetworkError) {
    return <ServerUnreachable onRetry={onRetry} secondary={homeLink("secondary")} />;
  }

  if (error instanceof ApiError && error.status === 404) {
    // Si falta la propia raíz no hay share al que volver.
    if (path === "") {
      return (
        <ErrorState
          tone="neutral"
          icon={FolderX}
          title="Esta carpeta compartida no existe"
          description="Puede que se haya desmontado o que el enlace no sea correcto."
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
