import { FolderOpen } from "lucide-react";
import type { Ref } from "react";
import { Link } from "react-router";
import { ServerUnreachable } from "@/components/ui/QueryState";
import { ApiError, NetworkError } from "@/lib/api";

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

/** Carpeta sin elementos; su título recibe el foco al entrar en ella. */
export function EmptyFolder({ headingRef }: { headingRef?: Ref<HTMLHeadingElement> }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-line bg-surface p-8 text-center">
      <FolderOpen aria-hidden="true" className="size-8 text-muted" />
      <h2 ref={headingRef} tabIndex={-1} className="text-base font-semibold">
        Esta carpeta está vacía
      </h2>
    </div>
  );
}

function errorTitle(error: ApiError): string {
  switch (error.status) {
    case 403:
      return "Sin acceso";
    case 404:
      return "No existe";
    case 503:
      return "La carpeta compartida no está montada";
    default:
      return "No se pudo cargar la carpeta";
  }
}

/** Error al listar: 403, 404, 503, red… siempre con salida a Inicio. */
export function ExplorerError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const backHome = (
    <Link
      to="/"
      className="inline-flex min-h-10 items-center rounded-sm border border-line bg-surface px-4 text-sm font-medium hover:bg-selection"
    >
      Volver a Inicio
    </Link>
  );

  if (error instanceof NetworkError) {
    return (
      <div className="flex flex-col items-start gap-2">
        <ServerUnreachable onRetry={onRetry} />
        {backHome}
      </div>
    );
  }

  const title = error instanceof ApiError ? errorTitle(error) : "No se pudo cargar la carpeta";
  const message = error instanceof Error ? error.message : "Error inesperado.";
  const retryable = !(error instanceof ApiError) || error.status >= 500;
  return (
    <div
      role="alert"
      className="flex flex-col items-start gap-3 rounded-lg border border-line bg-surface p-6"
    >
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="text-sm text-muted">{message}</p>
      <div className="flex flex-wrap gap-2">
        {backHome}
        {retryable && (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex min-h-10 items-center rounded-sm border border-line bg-surface px-4 text-sm font-medium hover:bg-selection"
          >
            Reintentar
          </button>
        )}
      </div>
    </div>
  );
}
