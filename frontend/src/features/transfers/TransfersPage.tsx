import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, CircleX, History, TriangleAlert, type LucideIcon } from "lucide-react";
import { useId, useState } from "react";
import { Link } from "react-router";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { errorMessage, Loading, QueryError } from "@/components/ui/QueryState";
import { PageHeader } from "@/components/ui/Section";
import { useToast } from "@/components/ui/Toast";
import { explorerHref, folderText, parentPath, splitPath } from "@/features/explorer/paths";
import { api } from "@/lib/api";
import { formatBytes, formatDate } from "@/lib/format";
import type { Share, UnfinishedUpload, UploadHistoryEntry, UploadResult } from "@/types/api";
import { ActiveElsewhere, CancelUnfinishedDialog, HalfwayUploads } from "./UnfinishedUploads";
import { liveText, UploadList } from "./UploadList";
import { uploadHistoryKey, useUploads } from "./UploadsProvider";
import { useUnfinishedUploads } from "./useUnfinishedUploads";

const PAGE_SIZE = 50;

/** Icono y texto de cada resultado: no depende solo del color. */
const RESULTS: Record<UploadResult, { icon: LucideIcon; tone: string; text: string }> = {
  completed: { icon: CircleCheck, tone: "text-accent", text: "Completada" },
  cancelled: { icon: CircleX, tone: "text-muted", text: "Cancelada" },
  abandoned: { icon: TriangleAlert, tone: "text-warning", text: "Sin terminar" },
};

/**
 * «Transferencias» (§7, ADR 0027 §91): lo que esta pestaña está subiendo, con las
 * mismas acciones que el panel flotante, lo que quedó a medias o se sube desde otro
 * navegador (§108) y el historial de subidas terminadas del usuario, que guarda el
 * servidor.
 */
export function TransfersPage() {
  const { items } = useUploads().state;
  // Las completadas pasan al historial.
  const pending = items.filter((item) => item.status !== "completed");
  const unfinished = useUnfinishedUploads(items);
  const [cancelling, setCancelling] = useState<UnfinishedUpload | null>(null);
  const currentId = useId();

  return (
    <>
      <PageHeader title="Transferencias" />
      <div className="flex flex-col gap-8">
        <section aria-labelledby={currentId}>
          <h2 id={currentId} className="mb-3 text-base font-semibold">
            En curso
          </h2>
          <p aria-live="polite" className="sr-only">
            {liveText(items)}
          </p>
          {unfinished.loaded && pending.length === 0 && unfinished.active.length === 0 && (
            <p className="text-sm text-muted">No hay subidas en curso.</p>
          )}
          <div className="flex flex-col gap-3">
            {pending.length > 0 && (
              <UploadList
                items={pending}
                label="Subidas en curso"
                className="rounded-sm border border-line bg-surface"
              />
            )}
            {unfinished.active.length > 0 && (
              <ActiveElsewhere uploads={unfinished.active} onCancel={setCancelling} />
            )}
          </div>
        </section>
        {unfinished.error !== null && (
          <div className="flex flex-col items-start gap-3">
            <Alert tone="error">
              No se pudo comprobar si tienes subidas a medias: {errorMessage(unfinished.error)}
            </Alert>
            <Button variant="secondary" onClick={unfinished.retry}>
              Volver a comprobar
            </Button>
          </div>
        )}
        {unfinished.halfway.length > 0 && (
          <HalfwayUploads uploads={unfinished.halfway} onCancel={setCancelling} />
        )}
        <UploadHistory />
      </div>
      {cancelling && (
        <CancelUnfinishedDialog upload={cancelling} onClose={() => setCancelling(null)} />
      )}
    </>
  );
}

function UploadHistory() {
  const titleId = useId();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [clearing, setClearing] = useState(false);
  // Misma consulta que el menú lateral: da el nombre de cada carpeta.
  const shares = useQuery({ queryKey: ["shares"], queryFn: api.shares });
  const history = useInfiniteQuery({
    queryKey: uploadHistoryKey,
    queryFn: ({ pageParam, signal }) =>
      api.uploadHistory({ cursor: pageParam, limit: PAGE_SIZE }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
  });
  const entries = history.data?.pages.flatMap((page) => page.entries) ?? [];

  const clear = useMutation({
    mutationFn: () => api.clearUploadHistory(),
    onSuccess: () => {
      setClearing(false);
      void queryClient.invalidateQueries({ queryKey: uploadHistoryKey });
      toast.success("Historial de subidas borrado.");
    },
  });

  return (
    <section aria-labelledby={titleId}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id={titleId} className="text-base font-semibold">
          Historial
        </h2>
        {entries.length > 0 && (
          <Button variant="secondary" onClick={() => setClearing(true)}>
            Borrar historial
          </Button>
        )}
      </div>

      {history.isPending ? (
        <Loading label="Cargando historial…" />
      ) : history.isError && !history.data ? (
        <QueryError error={history.error} onRetry={() => void history.refetch()} />
      ) : entries.length === 0 ? (
        <EmptyState
          icon={History}
          as="h3"
          title="Todavía no hay subidas en el historial"
          description="Aquí aparecerán las que se completen, se cancelen o se queden sin terminar."
        />
      ) : (
        <ul
          aria-label="Historial de subidas"
          className="flex flex-col divide-y divide-line rounded-sm border border-line bg-surface"
        >
          {entries.map((entry) => (
            <HistoryItem
              key={entry.id}
              entry={entry}
              share={shares.data?.shares.find((share) => share.id === entry.share_id)}
              sharesLoaded={shares.isSuccess}
            />
          ))}
        </ul>
      )}

      {history.isFetchNextPageError && (
        <div className="mt-3">
          <Alert tone="error">No se pudieron cargar más subidas: {errorMessage(history.error)}</Alert>
        </div>
      )}
      {history.hasNextPage && (
        <Button
          variant="secondary"
          className="mt-3"
          onClick={() => void history.fetchNextPage()}
          pending={history.isFetchingNextPage}
          pendingLabel="Cargando…"
        >
          Cargar más
        </Button>
      )}

      {clearing && (
        <ConfirmDialog
          title="Borrar historial"
          confirmLabel="Borrar historial"
          pending={clear.isPending}
          error={clear.isError ? errorMessage(clear.error) : null}
          onConfirm={() => clear.mutate()}
          onCancel={() => {
            setClearing(false);
            clear.reset();
          }}
        >
          <p>
            Se borrará la lista de tus subidas anteriores. Los archivos y las subidas en curso no se
            tocan.
          </p>
        </ConfirmDialog>
      )}
    </section>
  );
}

function HistoryItem({
  entry,
  share,
  sharesLoaded,
}: {
  entry: UploadHistoryEntry;
  /** Sin él (retirado o ya sin permiso) no hay a dónde enlazar. */
  share: Share | undefined;
  sharesLoaded: boolean;
}) {
  const { icon: Icon, tone, text } = RESULTS[entry.result];
  return (
    <li className="flex items-start gap-3 px-3 py-3 sm:px-4">
      <Icon aria-hidden="true" className={`mt-0.5 size-5 shrink-0 ${tone}`} />
      <div className="min-w-0 flex-1">
        <p className="break-words font-medium">{splitPath(entry.path).at(-1) ?? entry.path}</p>
        <p className="break-words text-sm text-muted">
          {share ? (
            <Link
              to={explorerHref(share.id, parentPath(entry.path))}
              className="text-accent underline-offset-4 hover:underline"
            >
              {folderText(share.name, entry.path)}
            </Link>
          ) : (
            sharesLoaded && "Carpeta no disponible"
          )}
        </p>
        <p className="mt-0.5 text-xs text-muted">
          <span className={`font-medium ${tone}`}>{text}</span> ·{" "}
          <span className="whitespace-nowrap">{formatBytes(entry.length)}</span> ·{" "}
          <time dateTime={entry.finished_at} className="whitespace-nowrap">
            {formatDate(entry.finished_at)}
          </time>
        </p>
      </div>
    </li>
  );
}
