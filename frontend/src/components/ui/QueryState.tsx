import { WifiOff } from "lucide-react";
import type { ReactNode } from "react";
import { NetworkError } from "@/lib/api";
import { Alert } from "./Alert";
import { Button } from "./Button";
import { ErrorState } from "./EmptyState";

export function Loading({ label = "Cargando…" }: { label?: string }) {
  return (
    <p role="status" className="py-6 text-sm text-muted">
      {label}
    </p>
  );
}

/** Mensaje de error de una consulta, con reintento. */
export function QueryError({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  if (error instanceof NetworkError) return <ServerUnreachable onRetry={onRetry} />;
  const message = error instanceof Error ? error.message : "Error inesperado.";
  return (
    <div className="flex flex-col items-start gap-3 py-4">
      <Alert tone="error">{message}</Alert>
      {onRetry && (
        <Button variant="secondary" onClick={onRetry}>
          Reintentar
        </Button>
      )}
    </div>
  );
}

/**
 * Servidor inalcanzable (§7): misma maquetación que el resto de errores, con
 * «Reintentar» como acción principal y, si se da, una salida secundaria.
 */
export function ServerUnreachable({
  onRetry,
  secondary,
}: {
  onRetry?: () => void;
  secondary?: ReactNode;
}) {
  return (
    <ErrorState
      icon={WifiOff}
      title="Servidor inalcanzable"
      description="No se puede conectar con Discodrilo. Comprueba que el servidor está en marcha y tu conexión a la red."
      actions={
        onRetry || secondary ? (
          <>
            {onRetry && <Button onClick={onRetry}>Reintentar</Button>}
            {secondary}
          </>
        ) : undefined
      }
    />
  );
}

/** Mensaje de un error de mutación para mostrar al usuario. */
export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return "Error inesperado.";
}
