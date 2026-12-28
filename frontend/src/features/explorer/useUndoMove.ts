import { useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@/components/ui/QueryState";
import { useToast } from "@/components/ui/Toast";
import { api } from "@/lib/api";
import type { MoveItemResult } from "@/types/api";
import { countText, nameOf } from "./BatchSummary";
import { destinationText, parentPath } from "./paths";

interface UndoMoveOptions {
  shareId: string;
  shareName: string;
  /** Lo devuelto, ya en el listado: para señalarlo. */
  onRestored: (paths: string[]) => void;
}

/**
 * «Deshacer» tras mover (ADR 0027 §126): cada elemento vuelve a su carpeta con el nombre
 * que tenía. Si mientras tanto otro lo ha ocupado, vuelve con otro nombre: no reemplaza.
 */
export function useUndoMove({ shareId, shareName, onRestored }: UndoMoveOptions) {
  const toast = useToast();
  const queryClient = useQueryClient();

  /** El nombre de antes, si al mover hubo que cambiarlo; si ya no está libre, se queda así. */
  async function originalName(back: string, original: string): Promise<string> {
    try {
      return (await api.rename(shareId, back, original)).path;
    } catch {
      return back;
    }
  }

  return async function undo(items: MoveItemResult[]) {
    // Todos salen de la misma carpeta.
    const [first] = items;
    if (!first) return;
    const originals = new Map(items.map((item) => [item.new_path ?? "", item.path]));
    const origin = parentPath(first.path);
    const place = destinationText(shareName, origin);
    const single = items.length === 1 ? nameOf(first.path) : null;
    const restored: string[] = [];
    let renamed = 0;
    let failure: string | undefined;
    try {
      const { results } = await api.move(shareId, [...originals.keys()], origin, "rename");
      for (const { path, new_path: back, error } of results) {
        if (back === null) {
          failure ??= error?.message ?? "Error desconocido.";
          continue;
        }
        const name = nameOf(originals.get(path) ?? path);
        const final = nameOf(path) === name ? back : await originalName(back, name);
        restored.push(final);
        if (nameOf(final) !== name) renamed += 1;
      }
    } catch (error) {
      failure = errorMessage(error);
    }

    if (failure !== undefined) {
      toast.error(
        single === null
          ? `Volvieron ${restored.length} de ${countText(items.length)} a ${place}. Del resto: ${failure}`
          : `«${single}» no pudo volver a ${place}: ${failure}`,
      );
    } else if (single !== null) {
      const text = `«${single}» volvió a ${place}`;
      toast.success(renamed > 0 ? `${text}, pero se llama «${nameOf(restored[0] ?? "")}».` : `${text}.`);
    } else {
      const text = `Volvieron ${countText(items.length)} a ${place}.`;
      toast.success(renamed > 0 ? `${text} Con otro nombre: ${renamed}.` : text);
    }
    await Promise.all(
      [["entries", shareId], ["folder-picker", shareId]].map((queryKey) =>
        queryClient.invalidateQueries({ queryKey }),
      ),
    );
    onRestored(restored);
  };
}
