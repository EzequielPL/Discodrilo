import { useQuery } from "@tanstack/react-query";
import { Lock, Plus, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { FileIcon } from "@/components/ui/FileIcon";
import { Loading, QueryError, errorMessage } from "@/components/ui/QueryState";
import { Section } from "@/components/ui/Section";
import { useToast } from "@/components/ui/Toast";
import { countText } from "@/features/explorer/BatchSummary";
import { useAdminShares } from "@/features/users/queries";
import { api } from "@/lib/api";
import type { AdminShare } from "@/types/api";
import { AddFolderDialog } from "./AddFolderDialog";
import { placeText } from "./place";
import { useAddShare, useDisks, useRemoveShare } from "./queries";

/** «Carpetas» en Ajustes (RF-13): lo que se comparte, con añadir y quitar sin reiniciar. */
export function FoldersSection() {
  const shares = useAdminShares();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<AdminShare | null>(null);
  const toast = useToast();
  const addButton = useRef<HTMLButtonElement>(null);

  // Al quitar una carpeta o recuperarla desaparece el botón pulsado: el foco va a uno
  // que siempre está (después del diálogo, que lo devuelve al suyo).
  const [done, setDone] = useState(0);
  useEffect(() => {
    if (done > 0) addButton.current?.focus();
  }, [done]);

  return (
    <Section
      title="Carpetas"
      description="Solo los administradores ven una carpeta nueva hasta que des permiso en «Usuarios»."
      actions={
        <Button ref={addButton} onClick={() => setAdding(true)}>
          <Plus aria-hidden="true" className="size-4" />
          Añadir carpeta
        </Button>
      }
    >
      {shares.data ? (
        shares.data.shares.length === 0 ? (
          <p className="text-sm text-muted">Todavía no has añadido carpetas.</p>
        ) : (
          <ul
            aria-label="Carpetas añadidas"
            className="divide-y divide-line rounded-md border border-line"
          >
            {shares.data.shares.map((share) => (
              <FolderRow
                key={share.id}
                share={share}
                onRemove={() => setRemoving(share)}
                onRecovered={() => setDone((count) => count + 1)}
              />
            ))}
          </ul>
        )
      ) : shares.isError ? (
        <QueryError error={shares.error} onRetry={() => void shares.refetch()} />
      ) : (
        <Loading label="Cargando carpetas…" />
      )}
      {adding && <AddFolderDialog onClose={() => setAdding(false)} />}
      {removing && (
        <RemoveDialog
          share={removing}
          onCancel={() => setRemoving(null)}
          onRemoved={() => {
            setRemoving(null);
            setDone((count) => count + 1);
            toast.success(`Se quitó «${removing.name}».`);
          }}
        />
      )}
    </Section>
  );
}

/** Texto bajo el nombre y, si la carpeta no está disponible, el motivo en una insignia. */
function describe(share: AdminShare, mounted: boolean | undefined): [string | null, string] {
  if (share.available) return [null, share.path ? placeText(share) : "Disco entero"];
  // Sin la lista de discos no se sabe por qué falta.
  if (mounted === undefined) return ["No disponible", placeText(share)];
  return mounted
    ? [
        "No encontrada",
        `No se puede abrir «${placeText(share)}». Comprueba que existe o quita la carpeta.`,
      ]
    : ["No montada", "Su disco no está montado. Vuelve a montarlo o quita la carpeta."];
}

function FolderRow({
  share,
  onRemove,
  onRecovered,
}: {
  share: AdminShare;
  onRemove: () => void;
  onRecovered: () => void;
}) {
  const toast = useToast();
  const disks = useDisks({ enabled: !share.available });
  const mounted = disks.data?.disks.some((disk) => disk.mount === share.mount);
  const retry = useAddShare(({ name }) => {
    toast.success(`«${name}» vuelve a estar disponible.`);
    onRecovered();
  });
  const [problem, detail] = describe(share, mounted);

  return (
    <li className="flex flex-wrap items-center gap-3 p-3">
      <FileIcon name="folder" className="size-5 shrink-0" />
      <div className="min-w-0 flex-1 basis-48">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="min-w-0 break-words font-medium">{share.name}</span>
          {problem && (
            <Badge tone="warning" icon={TriangleAlert}>
              {problem}
            </Badge>
          )}
          {share.available && share.read_only && <Badge icon={Lock}>Solo lectura</Badge>}
        </div>
        <p className="mt-0.5 break-words text-xs text-muted">{detail}</p>
        {retry.isError && (
          <Alert tone="error" className="mt-2">
            {errorMessage(retry.error)}
          </Alert>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {mounted && !share.available && (
          <Button
            variant="secondary"
            aria-label={`Reintentar abrir la carpeta ${share.name}`}
            onClick={() => retry.mutate(share)}
            pending={retry.isPending}
            pendingLabel="Abriendo…"
          >
            Reintentar
          </Button>
        )}
        <Button
          variant="secondary"
          aria-label={`Quitar la carpeta ${share.name}`}
          onClick={onRemove}
        >
          Quitar
        </Button>
      </div>
    </li>
  );
}

function RemoveDialog({
  share,
  onCancel,
  onRemoved,
}: {
  share: AdminShare;
  onCancel: () => void;
  onRemoved: () => void;
}) {
  const remove = useRemoveShare(onRemoved);
  // Solo hacen falta los recuentos por carpeta, que vienen con cualquier página.
  const trash = useQuery({
    queryKey: ["trash", "counts"],
    queryFn: () => api.allTrash({ limit: 1 }),
  });
  const inTrash = trash.data?.counts.find((item) => item.share_id === share.id)?.count ?? 0;
  return (
    <ConfirmDialog
      title={`Quitar «${share.name}»`}
      confirmLabel="Quitar carpeta"
      variant="primary"
      pending={remove.isPending}
      error={remove.isError ? errorMessage(remove.error) : null}
      onConfirm={() => remove.mutate(share)}
      onCancel={onCancel}
    >
      <div className="flex flex-col gap-3">
        <p>Dejará de verse para todos los usuarios.</p>
        <p>
          No se borra nada: se conservan los archivos, los permisos y la papelera. Para
          recuperarla, vuelve a añadirla.
        </p>
        <p>Las subidas en curso a esta carpeta no terminarán.</p>
        {inTrash > 0 && (
          <Alert tone="warning">
            Tiene {countText(inTrash)} en la papelera: no se {inTrash === 1 ? "podrá" : "podrán"}{" "}
            restaurar hasta que vuelvas a añadirla.
          </Alert>
        )}
      </div>
    </ConfirmDialog>
  );
}
