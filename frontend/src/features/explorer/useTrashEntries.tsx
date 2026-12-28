import { useQueryClient } from "@tanstack/react-query";
import { Undo2 } from "lucide-react";
import { useEffect, useRef, useState, type RefObject } from "react";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { errorMessage } from "@/components/ui/QueryState";
import { useToast } from "@/components/ui/Toast";
import { api } from "@/lib/api";
import type { Entry, TrashItemResult } from "@/types/api";
import { BatchSummary, countText, nameOf } from "./BatchSummary";

/** Con más elementos se avisa de que se están restaurando: va uno a uno. */
const MANY = 20;

interface TrashEntriesOptions {
  shareId: string;
  entries: Entry[];
  /** Quita de la selección lo que ya no está. */
  onRemoved: (paths: string[]) => void;
  /** Lo restaurado, ya en el listado: para señalarlo. */
  onRestored: (paths: string[]) => void;
  /** Elemento que recibe el foco cuando desaparece el eliminado. */
  onFocusPath: (path: string) => void;
  /** Título de la carpeta vacía: el foco, si no queda nada. */
  emptyHeadingRef: RefObject<HTMLElement | null>;
}

/**
 * Eliminar sin preguntar y con «Deshacer» en el aviso (ADR 0027 §113): lo que se
 * elimina va a la papelera, así que no se pierde. Solo se abre un diálogo si algo no
 * se pudo eliminar, con el motivo de cada uno. El borrado definitivo está en la Papelera.
 */
export function useTrashEntries({
  shareId,
  entries,
  onRemoved,
  onRestored,
  onFocusPath,
  emptyHeadingRef,
}: TrashEntriesOptions) {
  const toast = useToast();
  const queryClient = useQueryClient();
  // En curso, hasta que el listado deja de tenerlos: repetir la orden no los pide otra vez.
  const busy = useRef(new Set<string>());
  const [partial, setPartial] = useState<{
    results: TrashItemResult[];
    returnFocus: () => void;
  } | null>(null);

  const [emptied, setEmptied] = useState(false);
  useEffect(() => {
    if (!emptied || entries.length > 0) return;
    setEmptied(false);
    emptyHeadingRef.current?.focus();
  }, [emptied, entries, emptyHeadingRef]);

  function refresh() {
    return Promise.all(
      [["entries", shareId], ["folder-picker", shareId], ["trash"]].map((queryKey) =>
        queryClient.invalidateQueries({ queryKey }),
      ),
    );
  }

  async function restore(items: TrashItemResult[]) {
    if (items.length > MANY) toast.info(`Restaurando ${countText(items.length)}…`);
    const restored: string[] = [];
    let renamed = 0;
    let failure: unknown;
    for (const { entry_id: id } of items) {
      if (id === null) continue;
      try {
        const result = await api.restore(shareId, id);
        restored.push(result.path);
        if (result.renamed) renamed += 1;
      } catch (error) {
        failure ??= error;
      }
    }
    const [first] = items;
    const name = items.length === 1 && first ? nameOf(first.path) : null;
    if (failure === undefined) {
      toast.success(restoredText(name, restored, renamed));
    } else {
      toast.error(
        name === null
          ? `Se restauraron ${restored.length} de ${countText(items.length)}. Del resto: ${errorMessage(failure)}`
          : `No se pudo restaurar «${name}»: ${errorMessage(failure)}`,
      );
    }
    await refresh();
    onRestored(restored);
  }

  async function trash(targets: Entry[]) {
    const paths = targets.map((entry) => entry.path).filter((path) => !busy.current.has(path));
    if (paths.length === 0) return;
    const origin = document.activeElement;
    for (const path of paths) busy.current.add(path);
    try {
      const { results } = await api.trash(shareId, paths);
      const removed = results.filter((item) => item.ok);
      const removedPaths = new Set(removed.map((item) => item.path));
      onRemoved([...removedPaths]);

      const next = nextFocus(entries, removedPaths, origin);
      const returnFocus = () => {
        // Si mientras tanto se ha llevado a otro sitio, se queda allí.
        const active = document.activeElement;
        if (active !== origin && active !== document.body) return;
        if (next === null) setEmptied(true);
        else onFocusPath(next);
      };
      if (removed.length < results.length) {
        setPartial({ results, returnFocus });
        await refresh();
        return;
      }
      const undoable = removed.filter((item) => item.entry_id !== null);
      const [first] = removed;
      toast.success(
        removed.length === 1 && first
          ? `«${nameOf(first.path)}» se movió a la papelera.`
          : `Se movieron ${countText(removed.length)} a la papelera.`,
        undoable.length > 0
          ? { label: "Deshacer", icon: Undo2, onClick: () => void restore(undoable) }
          : undefined,
      );
      await refresh();
      returnFocus();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      for (const path of paths) busy.current.delete(path);
    }
  }

  function closePartial() {
    const returnFocus = partial?.returnFocus;
    setPartial(null);
    // Cuando el diálogo ya no esté.
    if (returnFocus) window.setTimeout(returnFocus);
  }

  const undoable = partial?.results.filter((item) => item.ok && item.entry_id !== null) ?? [];
  const dialog = partial && (
    <Dialog title="Resultado de la eliminación" onClose={closePartial}>
      <BatchSummary results={partial.results} okLabel="Enviados a la papelera" />
      <div className="flex flex-wrap justify-end gap-2">
        {undoable.length > 0 && (
          <Button
            variant="secondary"
            onClick={() => {
              setPartial(null);
              void restore(undoable);
            }}
          >
            <Undo2 aria-hidden="true" className="size-4" />
            Deshacer
          </Button>
        )}
        <Button onClick={closePartial} autoFocus>
          Cerrar
        </Button>
      </div>
    </Dialog>
  );

  return { trash, dialog };
}

/**
 * Tras eliminar, el foco va al siguiente elemento que queda y, si era el último, al
 * anterior; null si no queda ninguno. Si estaba en uno que no se elimina, sigue en él.
 */
function nextFocus(
  entries: Entry[],
  removed: ReadonlySet<string>,
  origin: Element | null,
): string | null {
  const index = origin?.closest<HTMLElement>("[data-index]")?.dataset.index;
  const focused = index === undefined ? undefined : entries[Number(index)];
  if (focused && !removed.has(focused.path)) return focused.path;
  let kept: string | null = null;
  let before: string | null = null;
  let after: string | null = null;
  for (const { path } of entries) {
    if (removed.has(path)) {
      before = kept;
      after = null;
    } else {
      kept = path;
      after ??= path;
    }
  }
  return after ?? before;
}

function restoredText(name: string | null, restored: string[], renamed: number): string {
  const [path] = restored;
  if (name !== null) {
    return renamed > 0 && path !== undefined
      ? `Se restauró «${name}» como «${nameOf(path)}»: ya había otro con ese nombre.`
      : `Se restauró «${name}».`;
  }
  const text = `Se restauraron ${countText(restored.length)}.`;
  return renamed > 0 ? `${text} Con otro nombre, porque ya había uno igual: ${renamed}.` : text;
}
