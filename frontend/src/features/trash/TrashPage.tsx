import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { File, Folder, Link2, RotateCcw, Trash2 } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { SelectField } from "@/components/ui/Field";
import { Loading, QueryError, ServerUnreachable, errorMessage } from "@/components/ui/QueryState";
import { PageHeader } from "@/components/ui/Section";
import { useToast } from "@/components/ui/Toast";
import { useCurrentUser } from "@/features/auth/session";
import { api, ApiError, NetworkError } from "@/lib/api";
import { formatDate } from "@/lib/format";
import type { Share, TrashEntry } from "@/types/api";

const PAGE_SIZE = 100;

export const trashKey = (shareId: string) => ["trash", shareId] as const;

/** Shares cuya papelera puede usar el usuario: permiso editar y montaje escribible. */
function writable(shares: Share[]): Share[] {
  return shares.filter((share) => share.access === "edit" && !share.read_only);
}

/** «Se borra hoy», «Se borra en 1 día», «Se borra en 12 días». */
export function daysLeftText(days: number): string {
  if (days <= 0) return "Se borra hoy";
  return `Se borra en ${days} ${days === 1 ? "día" : "días"}`;
}

/**
 * Papelera (§7, RF-8, ADR 0025 punto 8): selector de los shares con `editar`,
 * entradas con ruta original, autor y días restantes; restaurar; borrar
 * definitivamente y vaciar solo para admin.
 */
export function TrashPage() {
  const shares = useQuery({ queryKey: ["shares"], queryFn: api.shares });
  const [params, setParams] = useSearchParams();

  const options = shares.data ? writable(shares.data.shares) : [];
  const requested = params.get("share");
  const current = options.find((share) => share.id === requested) ?? options[0];

  return (
    <>
      <PageHeader title="Papelera" />
      {shares.isPending && <Loading />}
      {shares.isError && <QueryError error={shares.error} onRetry={() => void shares.refetch()} />}
      {shares.isSuccess &&
        (!current ? (
          <div className="rounded-lg border border-dashed border-line bg-surface p-8 text-center">
            <h2 className="text-base font-semibold">No hay papeleras disponibles</h2>
            <p className="mt-1 text-sm text-muted">
              Solo tienen papelera las carpetas compartidas en las que puedes editar y que no
              están montadas en solo lectura.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="sm:w-80">
              <SelectField
                label="Carpeta compartida"
                value={current.id}
                onChange={(event) => setParams({ share: event.target.value }, { replace: true })}
              >
                {options.map((share) => (
                  <option key={share.id} value={share.id}>
                    {share.name}
                  </option>
                ))}
              </SelectField>
            </div>
            <TrashList key={current.id} share={current} />
          </div>
        ))}
    </>
  );
}

/** Título del error al listar la papelera de un share. */
function listErrorTitle(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "SHARE_READ_ONLY") return "Carpeta compartida de solo lectura";
    if (error.status === 403) return "Sin permiso";
    if (error.status === 503) return "La carpeta compartida no está montada";
  }
  return "No se pudo cargar la papelera";
}

function TrashList({ share }: { share: Share }) {
  const isAdmin = useCurrentUser().role === "admin";
  const toast = useToast();
  const queryClient = useQueryClient();
  const [toPurge, setToPurge] = useState<TrashEntry | null>(null);
  const [emptying, setEmptying] = useState(false);

  const trash = useInfiniteQuery({
    queryKey: trashKey(share.id),
    queryFn: ({ pageParam, signal }) =>
      api.trashEntries(share.id, { cursor: pageParam, limit: PAGE_SIZE }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
  });
  const entries = trash.data?.pages.flatMap((page) => page.entries) ?? [];

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: trashKey(share.id) });
    void queryClient.invalidateQueries({ queryKey: ["entries", share.id] });
    void queryClient.invalidateQueries({ queryKey: ["folder-picker", share.id] });
  }

  const restore = useMutation({
    mutationFn: (entry: TrashEntry) => api.restore(share.id, entry.id),
    onSuccess: (result, entry) => {
      refresh();
      toast.success(
        result.renamed
          ? `«${entry.name}» restaurado como «/${result.path}» (ya existía un elemento con ese nombre).`
          : `«${entry.name}» restaurado en «/${result.path}».`,
      );
    },
    onError: (error, entry) => {
      toast.error(`No se pudo restaurar «${entry.name}»: ${errorMessage(error)}`);
    },
  });

  const purge = useMutation({
    mutationFn: (entry: TrashEntry) => api.purgeTrashEntry(share.id, entry.id),
    onSuccess: (_result, entry) => {
      setToPurge(null);
      refresh();
      toast.success(`«${entry.name}» se eliminó definitivamente.`);
    },
  });

  const empty = useMutation({
    mutationFn: () => api.emptyTrash(share.id),
    onSuccess: (result) => {
      setEmptying(false);
      refresh();
      if (result.failed > 0) {
        toast.error(
          `Se eliminaron ${result.purged} elementos; ${result.failed} no se pudieron eliminar.`,
        );
      } else {
        toast.success(`Papelera vaciada: se eliminaron ${result.purged} elementos.`);
      }
    },
  });

  if (trash.isPending) return <Loading label="Cargando papelera…" />;
  if (trash.isError && !trash.data) {
    if (trash.error instanceof NetworkError) {
      return <ServerUnreachable onRetry={() => void trash.refetch()} />;
    }
    return (
      <div
        role="alert"
        className="flex flex-col items-start gap-3 rounded-lg border border-line bg-surface p-6"
      >
        <h2 className="text-lg font-semibold">{listErrorTitle(trash.error)}</h2>
        <p className="text-sm text-muted">{errorMessage(trash.error)}</p>
        <Button variant="secondary" onClick={() => void trash.refetch()}>
          Reintentar
        </Button>
      </div>
    );
  }

  return (
    <section aria-label={`Papelera de ${share.name}`} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted">
          Los elementos se borran definitivamente a los 30 días.
        </p>
        {isAdmin && entries.length > 0 && (
          <Button variant="danger" onClick={() => setEmptying(true)}>
            <Trash2 aria-hidden="true" className="size-4" />
            Vaciar papelera
          </Button>
        )}
      </div>

      {entries.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-line bg-surface p-8 text-center">
          <Trash2 aria-hidden="true" className="size-8 text-muted" />
          <h2 className="text-base font-semibold">La papelera está vacía</h2>
        </div>
      ) : (
        <ul aria-label="Elementos en la papelera" className="flex flex-col gap-2">
          {entries.map((entry) => (
            <TrashItem
              key={entry.id}
              entry={entry}
              isAdmin={isAdmin}
              restoring={restore.isPending && restore.variables?.id === entry.id}
              onRestore={() => restore.mutate(entry)}
              onPurge={() => setToPurge(entry)}
            />
          ))}
        </ul>
      )}

      {trash.isFetchNextPageError && (
        <Alert tone="error">No se pudieron cargar más elementos: {errorMessage(trash.error)}</Alert>
      )}
      {trash.hasNextPage && (
        <div>
          <Button
            variant="secondary"
            onClick={() => void trash.fetchNextPage()}
            pending={trash.isFetchingNextPage}
            pendingLabel="Cargando…"
          >
            Cargar más
          </Button>
        </div>
      )}

      {toPurge && (
        <ConfirmDialog
          title={`Borrar «${toPurge.name}» definitivamente`}
          confirmLabel="Borrar definitivamente"
          pending={purge.isPending}
          error={purge.isError ? errorMessage(purge.error) : null}
          onConfirm={() => purge.mutate(toPurge)}
          onCancel={() => {
            setToPurge(null);
            purge.reset();
          }}
        >
          <p>
            «{toPurge.name}» se eliminará del disco. <strong>No se puede deshacer.</strong>
          </p>
        </ConfirmDialog>
      )}
      {emptying && (
        <ConfirmDialog
          title="Vaciar papelera"
          confirmLabel="Vaciar papelera"
          pending={empty.isPending}
          error={empty.isError ? errorMessage(empty.error) : null}
          onConfirm={() => empty.mutate()}
          onCancel={() => {
            setEmptying(false);
            empty.reset();
          }}
        >
          <p>
            Se eliminarán definitivamente todos los elementos de la papelera de «{share.name}».{" "}
            <strong>No se puede deshacer.</strong>
          </p>
        </ConfirmDialog>
      )}
    </section>
  );
}

const KIND_ICON = { file: File, dir: Folder, symlink: Link2 };
const KIND_LABEL = { file: "Archivo", dir: "Carpeta", symlink: "Enlace" };

function TrashItem({
  entry,
  isAdmin,
  restoring,
  onRestore,
  onPurge,
}: {
  entry: TrashEntry;
  isAdmin: boolean;
  restoring: boolean;
  onRestore: () => void;
  onPurge: () => void;
}) {
  const Icon = KIND_ICON[entry.kind] ?? File;
  return (
    <li className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-3 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-accent" />
        <div className="min-w-0 flex-1">
          <p className="break-words font-medium">
            {entry.name}
            <span className="sr-only"> ({KIND_LABEL[entry.kind] ?? "Elemento"})</span>
          </p>
          <p className="break-all text-sm text-muted">
            <span className="sr-only">Ruta original: </span>/{entry.original_path}
          </p>
          <p className="text-xs text-muted">
            Borrado por {entry.deleted_by} ·{" "}
            <time dateTime={entry.deleted_at}>{formatDate(entry.deleted_at)}</time>
          </p>
          <p
            className={`text-xs font-medium ${entry.days_left <= 3 ? "text-warning" : "text-muted"}`}
          >
            {daysLeftText(entry.days_left)}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          onClick={onRestore}
          pending={restoring}
          pendingLabel="Restaurando…"
          aria-label={`Restaurar ${entry.name}`}
        >
          <RotateCcw aria-hidden="true" className="size-4" />
          Restaurar
        </Button>
        {isAdmin && (
          <Button
            variant="danger"
            onClick={onPurge}
            aria-label={`Borrar definitivamente ${entry.name}`}
          >
            <Trash2 aria-hidden="true" className="size-4" />
            Borrar definitivamente
          </Button>
        )}
      </div>
    </li>
  );
}
