import { Download, FolderDown, FolderInput, FolderPlus, Pencil, Trash2, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/Button";

const SOON = "Disponible próximamente";

/** Acciones de modificación: visibles con permiso editar, pero aún sin implementar. */
function EditActions() {
  return (
    <>
      <Button variant="secondary" disabled title={SOON}>
        <Upload aria-hidden="true" className="size-4" />
        Subir
      </Button>
      <Button variant="secondary" disabled title={SOON}>
        <FolderPlus aria-hidden="true" className="size-4" />
        Nueva carpeta
      </Button>
      <Button variant="secondary" disabled title={SOON}>
        <Pencil aria-hidden="true" className="size-4" />
        Renombrar
      </Button>
      <Button variant="secondary" disabled title={SOON}>
        <FolderInput aria-hidden="true" className="size-4" />
        Mover
      </Button>
      <Button variant="secondary" disabled title={SOON}>
        <Trash2 aria-hidden="true" className="size-4" />
        Eliminar
      </Button>
    </>
  );
}

interface ToolbarProps {
  selected: number;
  canEdit: boolean;
  compact: boolean;
  folderEmpty: boolean;
  archivePending: boolean;
  onDownload: () => void;
  onDownloadFolder: () => void;
}

export function Toolbar({
  selected,
  canEdit,
  compact,
  folderEmpty,
  archivePending,
  onDownload,
  onDownloadFolder,
}: ToolbarProps) {
  return (
    <div role="toolbar" aria-label="Acciones" className="flex flex-wrap items-center gap-2">
      {!compact && (
        <Button
          onClick={onDownload}
          disabled={selected === 0}
          pending={archivePending}
          pendingLabel="Preparando ZIP…"
        >
          <Download aria-hidden="true" className="size-4" />
          Descargar
        </Button>
      )}
      <Button
        variant="secondary"
        onClick={onDownloadFolder}
        disabled={folderEmpty || archivePending}
      >
        <FolderDown aria-hidden="true" className="size-4" />
        Descargar carpeta
      </Button>
      {canEdit && <EditActions />}
      {!compact && (
        <p aria-live="polite" className="ml-auto text-sm text-muted">
          {selected > 0 && `${selected} ${selected === 1 ? "seleccionado" : "seleccionados"}`}
        </p>
      )}
    </div>
  );
}

interface SelectionBarProps {
  selected: number;
  canEdit: boolean;
  archivePending: boolean;
  onDownload: () => void;
  onClear: () => void;
}

/** Barra inferior de la selección en móvil. */
export function SelectionBar({
  selected,
  canEdit,
  archivePending,
  onDownload,
  onClear,
}: SelectionBarProps) {
  return (
    <div
      role="region"
      aria-label="Selección"
      className="fixed inset-x-0 bottom-0 z-20 flex flex-wrap items-center gap-2 border-t border-line bg-surface px-4 py-3"
    >
      <p aria-live="polite" className="mr-auto text-sm font-medium">
        {selected} {selected === 1 ? "seleccionado" : "seleccionados"}
      </p>
      <Button onClick={onDownload} pending={archivePending} pendingLabel="Preparando ZIP…">
        <Download aria-hidden="true" className="size-4" />
        Descargar
      </Button>
      {canEdit && (
        <>
          <Button variant="secondary" disabled title={SOON}>
            <FolderInput aria-hidden="true" className="size-4" />
            Mover
          </Button>
          <Button variant="secondary" disabled title={SOON}>
            <Trash2 aria-hidden="true" className="size-4" />
            Eliminar
          </Button>
        </>
      )}
      <Button variant="ghost" onClick={onClear} aria-label="Quitar selección">
        <X aria-hidden="true" className="size-4" />
      </Button>
    </div>
  );
}
