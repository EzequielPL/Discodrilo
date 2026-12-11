import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  File,
  Folder,
  Link2,
  RotateCcw,
  Trash2,
  TriangleAlert,
  Unplug,
} from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState, ErrorState } from "@/components/ui/EmptyState";
import { SelectField } from "@/components/ui/Field";
import { Loading, QueryError, ServerUnreachable, errorMessage } from "@/components/ui/QueryState";
import { PageHeader } from "@/components/ui/Section";
import { useToast } from "@/components/ui/Toast";
import { useCurrentUser } from "@/features/auth/session";
import { countText } from "@/features/explorer/BatchSummary";
import { splitPath } from "@/features/explorer/paths";
import { api, ApiError, NetworkError } from "@/lib/api";
import { formatDate } from "@/lib/format";
import type { EmptyTrashResult, RestoreResult, Share, TrashEntry } from "@/types/api";

const PAGE_SIZE = 100;

export const trashKey = (shareId: string) => ["trash", shareId] as const;

/** Shares cuya papelera puede usar el usuario: permiso editar y montaje escribible. */
function writable(shares: Share[]): Share[] {
  return shares.filter((share) => share.access === "edit" && !share.read_only);
}

/** «Se elimina hoy», «Se elimina en 1 día», «Se elimina en 12 días». */
export function daysLeftText(days: number): string {
  if (days <= 0) return "Se elimina hoy";
  return `Se elimina en ${days} ${days === 1 ? "día" : "días"}`;
}

/**
 * Carpeta que contiene `path` (relativa al share) como «share/carpeta»; en la
 * raíz, solo el nombre del share. No repite el nombre del elemento.
 */
export function folderText(shareName: string, path: string): string {
  const parent = splitPath(path).slice(0, -1);
  return parent.length ? `${shareName}/${parent.join("/")}` : shareName;
}

/** Aviso tras restaurar, con el nombre final si el servidor tuvo que renombrar. */
export function restoredText(name: string, shareName: string, result: RestoreResult): string {
  const where = folderText(shareName, result.path);
  if (!result.renamed) return `Se restauró «${name}» en «${where}».`;
  const finalName = splitPath(result.path).at(-1) ?? result.path;
  return `Se restauró «${name}» como «${finalName}» en «${where}» (ya existía un elemento con ese nombre).`;
}

/** «Se eliminó 1 elemento», «Se eliminaron 3 elementos». */
function purgedText(count: number): string {
  return `${count === 1 ? "Se eliminó" : "Se eliminaron"} ${countText(count)}`;
}

/** Resultado de vaciar la papelera, con plurales correctos. */
export function emptiedText({ purged, failed }: EmptyTrashResult): string {
  if (failed === 0) return `Papelera vaciada. ${purgedText(purged)}.`;
  const notPurged = `${countText(failed)} no se ${failed === 1 ? "pudo" : "pudieron"} eliminar`;
  const text = purged > 0 ? `${purgedText(purged)}; ${notPurged}` : notPurged;
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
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
          <EmptyState
            icon={Archive}
            title="No hay papeleras disponibles"
            description="Solo tienen papelera las carpetas compartidas en las que puedes editar y que no están montadas en solo lectura."
          />
        ) : (
          <div className="flex flex-col gap-4">
            {/* RF-8: purga automática a los 30 días. */}
            <Alert tone="info">
              Puedes restaurar lo que elimines durante 30 días, en su ubicación original; después se
              elimina automáticamente.
            </Alert>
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
      toast.success(restoredText(entry.name, share.name, result));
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
      if (result.failed > 0) toast.error(emptiedText(result));
      else toast.success(emptiedText(result));
    },
  });

  if (trash.isPending) return <Loading label="Cargando papelera…" />;
  if (trash.isError && !trash.data) {
    const retry = () => void trash.refetch();
    if (trash.error instanceof NetworkError) return <ServerUnreachable onRetry={retry} />;
    const unmounted = trash.error instanceof ApiError && trash.error.status === 503;
    return (
      <ErrorState
        icon={unmounted ? Unplug : TriangleAlert}
        title={listErrorTitle(trash.error)}
        description={errorMessage(trash.error)}
        actions={<Button onClick={retry}>Reintentar</Button>}
      />
    );
  }

  return (
    <section aria-label={`Papelera de ${share.name}`} className="flex flex-col gap-3">
      {/* Única acción peligrosa visible: vaciar (solo admin). */}
      {isAdmin && entries.length > 0 && (
        <div className="flex justify-end">
          <Button
            variant="danger"
            onClick={() => setEmptying(true)}
            className="min-h-11 w-full sm:min-h-10 sm:w-auto"
          >
            <Trash2 aria-hidden="true" className="size-4" />
            Vaciar papelera
          </Button>
        </div>
      )}

      {entries.length === 0 ? (
        <EmptyState
          icon={Trash2}
          title="La papelera está vacía"
          description={`Lo que elimines en «${share.name}» aparecerá aquí durante 30 días.`}
        />
      ) : (
        <ul aria-label="Elementos en la papelera" className="flex flex-col gap-2">
          {entries.map((entry) => (
            <TrashItem
              key={entry.id}
              entry={entry}
              shareName={share.name}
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
          title={`Eliminar «${toPurge.name}» definitivamente`}
          confirmLabel="Eliminar definitivamente"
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
  shareName,
  isAdmin,
  restoring,
  onRestore,
  onPurge,
}: {
  entry: TrashEntry;
  shareName: string;
  isAdmin: boolean;
  restoring: boolean;
  onRestore: () => void;
  onPurge: () => void;
}) {
  const Icon = KIND_ICON[entry.kind] ?? File;
  const purgeLabel = `Eliminar definitivamente «${entry.name}»`;
  return (
    <li className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-3 sm:flex-row sm:items-center sm:gap-4 sm:px-4">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-accent" />
        <div className="min-w-0 flex-1">
          <p className="break-words font-medium">
            {entry.name}
            <span className="sr-only"> ({KIND_LABEL[entry.kind] ?? "Elemento"})</span>
          </p>
          {/* break-words solo parte lo que no cabe en una línea (rutas sin espacios). */}
          <p className="break-words text-sm text-muted">
            Ubicación original: {folderText(shareName, entry.original_path)}
          </p>
          {/* Cada dato en una pieza: al no caber, salta entero a la línea siguiente. */}
          <p className="mt-0.5 text-xs text-muted">
            <span className="break-words">Eliminado por {entry.deleted_by}</span> ·{" "}
            <time dateTime={entry.deleted_at} className="whitespace-nowrap">
              {formatDate(entry.deleted_at)}
            </time>{" "}
            ·{" "}
            <span
              className={`whitespace-nowrap ${entry.days_left <= 3 ? "font-medium text-warning" : ""}`}
            >
              {daysLeftText(entry.days_left)}
            </span>
          </p>
        </div>
      </div>
      {/* Móvil: ambas acciones en una fila bajo el texto. */}
      <div className="flex items-center gap-2 pl-8 sm:pl-0">
        <Button
          variant="secondary"
          onClick={onRestore}
          pending={restoring}
          pendingLabel="Restaurando…"
          aria-label={`Restaurar ${entry.name}`}
          className="min-h-11 flex-1 sm:min-h-10 sm:flex-none"
        >
          <RotateCcw aria-hidden="true" className="size-4" />
          Restaurar
        </Button>
        {isAdmin && (
          <button
            type="button"
            onClick={onPurge}
            aria-label={purgeLabel}
            title={purgeLabel}
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-sm border border-line text-muted transition-colors duration-150 hover:border-danger hover:bg-danger-soft hover:text-danger sm:size-10"
          >
            <Trash2 aria-hidden="true" className="size-4" />
          </button>
        )}
      </div>
    </li>
  );
}
