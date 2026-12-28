import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, RotateCcw, Trash2, TriangleAlert, Unplug } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState, ErrorState } from "@/components/ui/EmptyState";
import { FileIcon } from "@/components/ui/FileIcon";
import { Loading, QueryError, ServerUnreachable, errorMessage } from "@/components/ui/QueryState";
import { PageHeader } from "@/components/ui/Section";
import { useToast } from "@/components/ui/Toast";
import { useCurrentUser } from "@/features/auth/session";
import { countText } from "@/features/explorer/BatchSummary";
import { iconKindByName } from "@/features/explorer/describe";
import { folderText, splitPath } from "@/features/explorer/paths";
import { api, ApiError, NetworkError } from "@/lib/api";
import { formatDate } from "@/lib/format";
import type { EmptyTrashResult, RestoreResult, Share, TrashEntry } from "@/types/api";
import { trashShares } from "./access";
import { FolderFilter } from "./FolderFilter";

const PAGE_SIZE = 100;

/** «Se elimina hoy», «Se elimina en 1 día», «Se elimina en 12 días». */
export function daysLeftText(days: number): string {
  if (days <= 0) return "Se elimina hoy";
  return `Se elimina en ${days} ${days === 1 ? "día" : "días"}`;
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
 * Papelera (§7, RF-8, ADR 0025 puntos 8 y 18): lo eliminado en todos los shares con
 * `editar` o en uno (`?share=`), con ruta original, autor y días restantes;
 * restaurar; borrar definitivamente y vaciar (lo que se está viendo) solo para admin.
 */
export function TrashPage() {
  const shares = useQuery({ queryKey: ["shares"], queryFn: api.shares });
  const options = shares.data ? trashShares(shares.data.shares) : [];

  return (
    <>
      <PageHeader title="Papelera" />
      {shares.isPending && <Loading />}
      {shares.isError && <QueryError error={shares.error} onRetry={() => void shares.refetch()} />}
      {shares.isSuccess &&
        (options.length === 0 ? (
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
            <TrashList shares={options} />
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

function TrashListError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  if (error instanceof NetworkError) return <ServerUnreachable onRetry={onRetry} />;
  const unmounted = error instanceof ApiError && error.status === 503;
  return (
    <ErrorState
      icon={unmounted ? Unplug : TriangleAlert}
      title={listErrorTitle(error)}
      description={errorMessage(error)}
      actions={<Button onClick={onRetry}>Reintentar</Button>}
    />
  );
}

/** `shares`: los que tienen papelera, al menos uno. */
function TrashList({ shares }: { shares: Share[] }) {
  const [params, setParams] = useSearchParams();
  const requested = params.get("share");
  // Con un solo share no hay nada que filtrar: «Todas» ya es él.
  const only = shares.length === 1 ? shares[0] : undefined;
  const filtered = only ? undefined : shares.find((share) => share.id === requested);
  const target = only ?? filtered;

  const isAdmin = useCurrentUser().role === "admin";
  const toast = useToast();
  const queryClient = useQueryClient();
  const [toPurge, setToPurge] = useState<TrashEntry | null>(null);
  // Lo que se confirmó vaciar: una carpeta o, sin `share`, todas.
  const [emptying, setEmptying] = useState<{ share?: Share } | null>(null);

  // La de todas se pide siempre: trae también cuántos elementos hay en cada carpeta.
  const all = useInfiniteQuery({
    queryKey: ["trash"],
    queryFn: ({ pageParam, signal }) =>
      api.allTrash({ cursor: pageParam, limit: PAGE_SIZE }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
  });
  const one = useInfiniteQuery({
    queryKey: ["trash", filtered?.id],
    queryFn: ({ pageParam, signal }) =>
      api.trashEntries(filtered?.id ?? "", { cursor: pageParam, limit: PAGE_SIZE }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    enabled: filtered !== undefined,
  });
  const trash = filtered ? one : all;
  const entries = trash.data?.pages.flatMap((page) => page.entries) ?? [];

  const counts = all.data?.pages.at(-1)?.counts ?? [];
  const folders = shares
    .map(({ id, name }) => ({
      id,
      name,
      count: counts.find((c) => c.share_id === id)?.count ?? 0,
    }))
    .filter((folder) => folder.count > 0 || folder.id === filtered?.id);
  const total = folders.reduce((sum, folder) => sum + folder.count, 0);
  const listed = filtered ? folders.find((f) => f.id === filtered.id)?.count : total;

  const shareName = (id: string) => shares.find((share) => share.id === id)?.name ?? "";

  /** Sin `shareId`, de todas las carpetas. */
  function refresh(shareId?: string) {
    const scope = shareId === undefined ? [] : [shareId];
    void queryClient.invalidateQueries({ queryKey: ["trash"] });
    void queryClient.invalidateQueries({ queryKey: ["entries", ...scope] });
    void queryClient.invalidateQueries({ queryKey: ["folder-picker", ...scope] });
  }

  const restore = useMutation({
    mutationFn: (entry: TrashEntry) => api.restore(entry.share_id, entry.id),
    onSuccess: (result, entry) => {
      refresh(entry.share_id);
      toast.success(restoredText(entry.name, shareName(entry.share_id), result));
    },
    onError: (error, entry) => {
      toast.error(`No se pudo restaurar «${entry.name}»: ${errorMessage(error)}`);
    },
  });

  const purge = useMutation({
    mutationFn: (entry: TrashEntry) => api.purgeTrashEntry(entry.share_id, entry.id),
    onSuccess: (_result, entry) => {
      setToPurge(null);
      refresh(entry.share_id);
      toast.success(`«${entry.name}» se eliminó definitivamente.`);
    },
  });

  const empty = useMutation({
    mutationFn: ({ share }: { share?: Share }) =>
      share ? api.emptyTrash(share.id) : api.emptyAllTrash(),
    // También si falla: puede haberse vaciado una parte.
    onSettled: (_result, _error, { share }) => refresh(share?.id),
    onSuccess: (result) => {
      setEmptying(null);
      if (result.failed > 0) toast.error(emptiedText(result));
      else toast.success(emptiedText(result));
    },
  });

  if (all.isPending) return <Loading label="Cargando papelera…" />;

  return (
    <section
      aria-label={target ? `Papelera de ${target.name}` : "Papelera de todas las carpetas"}
      className="flex flex-col gap-3"
    >
      {/* Con todo en una misma carpeta no hay nada que elegir (ADR 0027 §138). */}
      {!only && folders.length > 1 && (
        <FolderFilter
          options={folders}
          total={total}
          selected={filtered?.id ?? null}
          onSelect={(id) => setParams(id ? { share: id } : {}, { replace: true })}
        />
      )}
      {entries.length > 0 && (
        // Mismo alto con y sin botón: al filtrar, la lista no se mueve.
        <div className="flex min-h-11 items-center justify-between gap-3 sm:min-h-10">
          <p className="min-w-0 break-words text-sm text-muted">
            {filtered && `${filtered.name} · `}
            {/* Espacio duro: el número no se separa de «elementos». */}
            {countText(listed || entries.length).replace(" ", "\u00a0")}
          </p>
          {/* Única acción peligrosa visible: vaciar lo que se está viendo (solo admin). */}
          {isAdmin && (
            <Button
              variant="danger"
              onClick={() => setEmptying({ share: target })}
              className="shrink-0"
            >
              <Trash2 aria-hidden="true" className="size-4" />
              Vaciar papelera
            </Button>
          )}
        </div>
      )}

      {trash.isPending ? (
        <Loading label="Cargando papelera…" />
      ) : trash.isError && !trash.data ? (
        <TrashListError error={trash.error} onRetry={() => void trash.refetch()} />
      ) : entries.length === 0 ? (
        <EmptyState
          icon={Trash2}
          title="La papelera está vacía"
          description={`Lo que elimines en ${target ? `«${target.name}»` : "tus carpetas"} aparecerá aquí durante 30 días.`}
        />
      ) : (
        <ul aria-label="Elementos en la papelera" className="flex flex-col gap-2">
          {entries.map((entry) => (
            <TrashItem
              key={entry.id}
              entry={entry}
              shareName={shareName(entry.share_id)}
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
          <p>«{toPurge.name}» se eliminará del disco.</p>
          <IrreversibleAlert />
        </ConfirmDialog>
      )}
      {emptying && (
        <ConfirmDialog
          title={emptying.share ? "Vaciar papelera" : "Vaciar la papelera de todas las carpetas"}
          confirmLabel={emptying.share ? "Vaciar papelera" : "Vaciar todo"}
          pending={empty.isPending}
          error={empty.isError ? errorMessage(empty.error) : null}
          onConfirm={() => empty.mutate(emptying)}
          onCancel={() => {
            setEmptying(null);
            empty.reset();
          }}
        >
          <p>
            {emptying.share
              ? `Se eliminarán definitivamente todos los elementos de la papelera de «${emptying.share.name}».`
              : `Se eliminará definitivamente todo lo que hay en la papelera: ${countText(total)} en ${folders.length} ${folders.length === 1 ? "carpeta" : "carpetas"}.`}
          </p>
          <IrreversibleAlert />
        </ConfirmDialog>
      )}
    </section>
  );
}

/** Aviso de las confirmaciones que borran definitivamente. */
function IrreversibleAlert() {
  return (
    <Alert tone="warning" className="mt-3">
      <strong>No se puede deshacer.</strong> Lo que elimines aquí ya no se podrá restaurar.
    </Alert>
  );
}

const KIND_ICON = { dir: "folder", symlink: "link" } as const;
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
  const purgeLabel = `Eliminar definitivamente «${entry.name}»`;
  return (
    <li className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-3 sm:flex-row sm:items-center sm:gap-4 sm:px-4">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        {/* Como en el explorador: todos en `muted` (ADR 0027 §73, sustituye §72). */}
        <FileIcon
          name={entry.kind === "file" ? iconKindByName(entry.name) : (KIND_ICON[entry.kind] ?? "file")}
          className="mt-0.5 size-5"
        />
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
          className="flex-1 sm:flex-none"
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
