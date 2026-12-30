import { Alert } from "@/components/ui/Alert";
import { formatCount, plural } from "@/lib/format";
import type { ItemError } from "@/types/api";
import { splitPath } from "./paths";

export interface ItemOutcome {
  path: string;
  ok: boolean;
  error: ItemError | null;
}

/** "1 elemento", "3 elementos", "10.000 elementos". */
export function countText(count: number): string {
  return `${formatCount(count)} ${plural(count, "elemento")}`;
}

export function nameOf(path: string): string {
  return splitPath(path).at(-1) ?? path;
}

/**
 * Resumen de una operación múltiple con resultado por elemento (ADR 0011):
 * cuántos salieron bien y, de los que fallaron, el motivo de cada uno.
 */
export function BatchSummary({
  results,
  okLabel,
}: {
  results: ItemOutcome[];
  /** Participio para los correctos: «Movidos», «Enviados a la papelera»… */
  okLabel: string;
}) {
  const failed = results.filter((result) => !result.ok);
  const ok = results.length - failed.length;
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p role="status">
        {okLabel}: {ok}.{failed.length > 0 && ` Con error: ${failed.length}.`}
      </p>
      {failed.length > 0 && (
        <Alert tone="error">
          No se {plural(failed.length, "pudo", "pudieron")} procesar {countText(failed.length)}:
          <ul className="mt-2 flex max-h-60 list-disc flex-col gap-1 overflow-auto pl-5">
            {failed.map((result) => (
              <li key={result.path} className="break-words">
                <span className="font-medium">{nameOf(result.path)}</span>
                {": "}
                {result.error?.message ?? "Error desconocido."}
              </li>
            ))}
          </ul>
        </Alert>
      )}
    </div>
  );
}
