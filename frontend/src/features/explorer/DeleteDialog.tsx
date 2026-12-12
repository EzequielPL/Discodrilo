import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { errorMessage } from "@/components/ui/QueryState";
import { useToast } from "@/components/ui/Toast";
import { api } from "@/lib/api";
import type { Entry, TrashItemResult } from "@/types/api";
import { BatchSummary, countText } from "./BatchSummary";

interface DeleteDialogProps {
  shareId: string;
  entries: Entry[];
  /** Solo un admin ve la variante de borrado definitivo (RF-8, ADR 0025 punto 5). */
  isAdmin: boolean;
  onClose: () => void;
  /** Rutas que ya no están en la carpeta (para quitarlas de la selección). */
  onDone: (removed: string[]) => void;
}

/** Nombres que se listan en el diálogo de borrado múltiple (ADR 0027 §40). */
export const DELETE_PREVIEW = 5;

/**
 * Nombres visibles en la confirmación de un borrado múltiple: los primeros
 * `max` y, si hay más, «y 1 elemento más» / «y N elementos más».
 */
export function deletePreview(
  names: string[],
  max = DELETE_PREVIEW,
): { shown: string[]; more: string | null } {
  // Si solo sobrara uno, se muestra en vez de «y 1 elemento más».
  if (names.length <= max + 1) return { shown: names, more: null };
  const rest = names.length - max;
  return { shown: names.slice(0, max), more: `y ${countText(rest)} más` };
}

/** «Confirmar borrado» (§7): a la papelera o, para admin, definitivo. */
export function DeleteDialog({ shareId, entries, isAdmin, onClose, onDone }: DeleteDialogProps) {
  const toast = useToast();
  const [permanent, setPermanent] = useState(false);
  const [results, setResults] = useState<TrashItemResult[] | null>(null);
  const [usedPermanent, setUsedPermanent] = useState(false);
  const count = entries.length;
  const single = count === 1 ? entries[0] : undefined;

  const mutation = useMutation({
    mutationFn: (purge: boolean) => {
      const paths = entries.map((entry) => entry.path);
      return purge ? api.purge(shareId, paths) : api.trash(shareId, paths);
    },
    onSuccess: ({ results: items }, purge) => {
      const removed = items.filter((item) => item.ok).map((item) => item.path);
      onDone(removed);
      if (removed.length === items.length) {
        toast.success(successText(removed.length, purge, single?.name));
        onClose();
      } else {
        setUsedPermanent(purge);
        setResults(items);
      }
    },
  });

  if (results) {
    return (
      <Dialog title="Resultado del borrado" onClose={onClose}>
        <BatchSummary
          results={results}
          okLabel={usedPermanent ? "Eliminados definitivamente" : "Enviados a la papelera"}
        />
        <div className="flex justify-end">
          <Button onClick={onClose} autoFocus>
            Cerrar
          </Button>
        </div>
      </Dialog>
    );
  }

  const title = single ? `Eliminar «${single.name}»` : `Eliminar ${countText(count)}`;

  return (
    <Dialog title={title} onClose={onClose}>
      <div className="flex flex-col gap-2 text-sm">
        {permanent ? (
          <p>
            {single
              ? `«${single.name}» se eliminará definitivamente.`
              : `Se eliminarán definitivamente ${countText(count)}.`}{" "}
            <strong>No se puede deshacer.</strong>
          </p>
        ) : (
          <p>
            {single
              ? `«${single.name}» se moverá a la papelera.`
              : `Se moverán ${countText(count)} a la papelera.`}{" "}
            {single ? "Podrás restaurarlo" : "Podrás restaurarlos"} durante 30 días desde la
            Papelera.
          </p>
        )}
        {!single && <NameList names={entries.map((entry) => entry.name)} />}
        {isAdmin && (
          <label className="mt-2 flex items-start gap-2 rounded-sm border border-danger p-3">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-accent"
              checked={permanent}
              onChange={(event) => setPermanent(event.target.checked)}
            />
            <span>
              <span className="font-medium text-danger">Eliminar definitivamente</span> (no se
              puede deshacer)
            </span>
          </label>
        )}
      </div>
      {mutation.isError && <Alert tone="error">{errorMessage(mutation.error)}</Alert>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" onClick={onClose} autoFocus>
          Cancelar
        </Button>
        <Button
          variant="danger"
          onClick={() => mutation.mutate(permanent)}
          pending={mutation.isPending}
          pendingLabel="Eliminando…"
        >
          {permanent ? "Eliminar definitivamente" : "Mover a la papelera"}
        </Button>
      </div>
    </Dialog>
  );
}

function NameList({ names }: { names: string[] }) {
  const { shown, more } = deletePreview(names);
  return (
    <ul
      aria-label="Elementos que se eliminarán"
      className="flex flex-col gap-1 rounded-sm border border-line bg-bg px-3 py-2"
    >
      {/* Todo sale de la misma carpeta: los nombres no se repiten. */}
      {shown.map((name) => (
        <li key={name} className="truncate font-medium" title={name}>
          {name}
        </li>
      ))}
      {more && <li className="text-muted">{more}</li>}
    </ul>
  );
}

function successText(count: number, purge: boolean, singleName?: string): string {
  if (purge) {
    return singleName
      ? `«${singleName}» se eliminó definitivamente.`
      : `Se eliminaron definitivamente ${countText(count)}.`;
  }
  return singleName
    ? `«${singleName}» se movió a la papelera.`
    : `Se movieron ${countText(count)} a la papelera.`;
}
