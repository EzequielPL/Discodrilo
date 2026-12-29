import type { Entry } from "@/types/api";

/**
 * Nombre en escritorio: un clic en él abre (ADR 0027 §142). Mide solo el texto, para que
 * el resto de la tarjeta o de la fila siga seleccionando.
 */
export function EntryName({ entry, className = "" }: { entry: Entry; className?: string }) {
  const opens = !entry.disabled && entry.kind !== "other";
  return (
    <span
      data-entry-name={opens ? "" : undefined}
      title={entry.name}
      className={`block w-fit max-w-full truncate ${
        opens ? "cursor-pointer underline-offset-2 hover:underline" : ""
      } ${className}`}
    >
      {entry.name}
    </span>
  );
}
