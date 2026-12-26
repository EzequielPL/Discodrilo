import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, FolderPlus, House } from "lucide-react";
import { useId, useMemo, useState, type FormEvent } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { TextField } from "@/components/ui/Field";
import { FileIcon } from "@/components/ui/FileIcon";
import { errorMessage } from "@/components/ui/QueryState";
import { useToast } from "@/components/ui/Toast";
import { ShareIcon } from "@/features/shares/ShareIcon";
import { api, ApiError } from "@/lib/api";
import { validateEntryName } from "@/lib/validation";
import type { Entry, MoveItemResult, ShareKind } from "@/types/api";
import { BatchSummary, countText } from "./BatchSummary";
import { crumbs } from "./paths";

interface MoveDialogProps {
  shareId: string;
  shareName: string;
  shareKind: ShareKind | undefined;
  /** Carpeta en la que están los elementos (destino inválido). */
  currentPath: string;
  entries: Entry[];
  onClose: () => void;
  /** Rutas que ya no están en la carpeta (para quitarlas de la selección). */
  onDone: (moved: string[]) => void;
}

export const folderPickerKey = (shareId: string, path: string) =>
  ["folder-picker", shareId, path] as const;

/** `path` es una de las carpetas movidas o está dentro de alguna. */
function insideAny(path: string, folders: string[]): boolean {
  return folders.some((folder) => path === folder || path.startsWith(`${folder}/`));
}

/**
 * «Mover a…» (§7, RF-7): selector de carpetas del mismo share con migas propias.
 * El destino es la carpeta que se está viendo. Son destinos inválidos la carpeta
 * actual de los elementos y cualquier carpeta movida o descendiente suya.
 */
export function MoveDialog({
  shareId,
  shareName,
  shareKind,
  currentPath,
  entries,
  onClose,
  onDone,
}: MoveDialogProps) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [browse, setBrowse] = useState("");
  const [creating, setCreating] = useState(false);
  const [results, setResults] = useState<MoveItemResult[] | null>(null);
  const listId = useId();
  const reasonId = useId();

  const movedFolders = useMemo(
    () => entries.filter((entry) => entry.kind === "dir").map((entry) => entry.path),
    [entries],
  );

  const folders = useInfiniteQuery({
    queryKey: folderPickerKey(shareId, browse),
    queryFn: ({ pageParam, signal }) =>
      api.entries(shareId, { path: browse, sort: "name", order: "asc", cursor: pageParam }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
  });
  const dirs = useMemo(
    () =>
      (folders.data?.pages ?? [])
        .flatMap((page) => page.entries)
        .filter((entry) => entry.kind === "dir" && !entry.disabled),
    [folders.data],
  );

  const reason =
    browse === currentPath
      ? "Los elementos ya están en esta carpeta."
      : insideAny(browse, movedFolders)
        ? "No se puede mover una carpeta dentro de sí misma."
        : null;

  const move = useMutation({
    mutationFn: () =>
      api.move(
        shareId,
        entries.map((entry) => entry.path),
        browse,
      ),
    onSuccess: ({ results: items }) => {
      const moved = items.filter((item) => item.ok).map((item) => item.path);
      onDone(moved);
      if (moved.length === items.length) {
        const single = entries.length === 1 ? entries[0]?.name : undefined;
        toast.success(
          single
            ? `«${single}» se movió a ${destinationText(shareName, browse)}.`
            : `Se movieron ${countText(moved.length)} a ${destinationText(shareName, browse)}.`,
        );
        onClose();
      } else {
        setResults(items);
      }
    },
  });

  if (results) {
    return (
      <Dialog title="Resultado del movimiento" onClose={onClose}>
        <BatchSummary results={results} okLabel="Movidos" />
        <div className="flex justify-end">
          <Button onClick={onClose} autoFocus>
            Cerrar
          </Button>
        </div>
      </Dialog>
    );
  }

  const single = entries.length === 1 ? entries[0] : undefined;
  const title = single ? `Mover «${single.name}»` : `Mover ${countText(entries.length)}`;
  const trail = [{ name: shareName, path: "" }, ...crumbs(browse)];

  return (
    <Dialog title={title} onClose={onClose} size="lg">
      <nav aria-label="Ruta del destino">
        <ol className="flex flex-wrap items-center gap-1 text-sm">
          <li>
            <House aria-hidden="true" className="size-4 text-muted" />
          </li>
          {trail.map((item, index) => {
            const last = index === trail.length - 1;
            return (
              <li key={item.path || "/"} className="flex min-w-0 items-center gap-1">
                <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted" />
                <button
                  type="button"
                  onClick={() => setBrowse(item.path)}
                  aria-current={last ? "location" : undefined}
                  className={`inline-flex min-h-8 max-w-40 items-center gap-1.5 rounded-sm px-1 hover:text-accent ${
                    last ? "font-semibold text-fg" : "text-muted"
                  }`}
                >
                  {index === 0 && shareKind && <ShareIcon kind={shareKind} className="size-4" />}
                  <span className="truncate">{item.name}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      <div className="flex max-h-72 min-h-40 flex-col overflow-auto rounded-sm border border-line">
        {folders.isPending ? (
          <p role="status" className="p-3 text-sm text-muted">
            Cargando carpetas…
          </p>
        ) : folders.isError && !folders.data ? (
          <div className="flex flex-col items-start gap-2 p-3">
            <Alert tone="error">{errorMessage(folders.error)}</Alert>
            <Button variant="secondary" onClick={() => void folders.refetch()}>
              Reintentar
            </Button>
          </div>
        ) : dirs.length === 0 && !folders.hasNextPage ? (
          <p className="p-3 text-sm text-muted">No hay subcarpetas aquí.</p>
        ) : (
          <ul id={listId} aria-label="Carpetas" className="flex flex-col">
            {dirs.map((dir) => {
              const blocked = insideAny(dir.path, movedFolders);
              return (
                <li key={dir.path} className="border-b border-line last:border-b-0">
                  <button
                    type="button"
                    disabled={blocked}
                    onClick={() => setBrowse(dir.path)}
                    title={blocked ? "No se puede mover una carpeta dentro de sí misma" : undefined}
                    className="flex min-h-11 w-full items-center gap-3 px-3 text-left text-sm hover:bg-selection disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
                  >
                    <FileIcon name="folder" className="size-4" />
                    <span className="min-w-0 flex-1 truncate">{dir.name}</span>
                    {blocked ? (
                      <span className="text-xs text-muted">(se está moviendo)</span>
                    ) : (
                      <ChevronRight aria-hidden="true" className="size-4 text-muted" />
                    )}
                  </button>
                </li>
              );
            })}
            {folders.hasNextPage && (
              <li className="p-2">
                <Button
                  variant="ghost"
                  onClick={() => void folders.fetchNextPage()}
                  pending={folders.isFetchingNextPage}
                  pendingLabel="Cargando…"
                >
                  Cargar más carpetas
                </Button>
              </li>
            )}
          </ul>
        )}
      </div>

      {creating ? (
        <PickerNewFolder
          shareId={shareId}
          parent={browse}
          onCancel={() => setCreating(false)}
          onCreated={(created) => {
            setCreating(false);
            void queryClient.invalidateQueries({ queryKey: folderPickerKey(shareId, browse) });
            void queryClient.invalidateQueries({ queryKey: ["entries", shareId] });
            setBrowse(created.path);
          }}
        />
      ) : (
        <div>
          <Button variant="secondary" onClick={() => setCreating(true)}>
            <FolderPlus aria-hidden="true" className="size-4" />
            Nueva carpeta
          </Button>
        </div>
      )}

      <p className="text-sm">
        Destino: <span className="font-medium">{destinationText(shareName, browse)}</span>
      </p>
      {reason && (
        <p id={reasonId} className="text-sm text-muted">
          {reason}
        </p>
      )}
      {move.isError && <Alert tone="error">{errorMessage(move.error)}</Alert>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Cancelar
        </Button>
        <Button
          onClick={() => move.mutate()}
          disabled={reason !== null}
          aria-describedby={reason ? reasonId : undefined}
          pending={move.isPending}
          pendingLabel="Moviendo…"
        >
          Mover aquí
        </Button>
      </div>
    </Dialog>
  );
}

function destinationText(shareName: string, path: string): string {
  return path ? `«${shareName}/${path}»` : `«${shareName}»`;
}

/** Crear carpeta dentro del selector, en la carpeta que se está viendo. */
function PickerNewFolder({
  shareId,
  parent,
  onCancel,
  onCreated,
}: {
  shareId: string;
  parent: string;
  onCancel: () => void;
  onCreated: (entry: Entry) => void;
}) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: (value: string) => api.createFolder(shareId, parent, value),
    onSuccess: onCreated,
    onError: (failure, value) => {
      setError(
        failure instanceof ApiError && failure.code === "CONFLICT"
          ? `Ya existe un elemento llamado «${value}» en esta carpeta.`
          : errorMessage(failure),
      );
    },
  });

  // Formulario anidado en el diálogo: no es un <form> para no enviar el de fuera.
  function submit(event?: FormEvent) {
    event?.preventDefault();
    const invalid = validateEntryName(name);
    setError(invalid);
    if (!invalid) create.mutate(name);
  }

  return (
    <div className="flex flex-col gap-2 rounded-sm border border-line p-3">
      <TextField
        label="Nombre de la nueva carpeta"
        value={name}
        autoFocus
        autoComplete="off"
        error={error}
        onChange={(event) => {
          setName(event.target.value);
          setError(null);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") submit(event);
        }}
      />
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" onClick={onCancel} aria-label="Cancelar la nueva carpeta">
          Cancelar
        </Button>
        <Button onClick={() => submit()} pending={create.isPending} pendingLabel="Creando…">
          Crear carpeta
        </Button>
      </div>
    </div>
  );
}
