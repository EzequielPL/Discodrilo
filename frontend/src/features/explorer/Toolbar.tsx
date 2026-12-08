import { Download, FolderDown, FolderInput, FolderPlus, Pencil, Trash2, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/Button";

const SOON = "Disponible próximamente";

/** Acciones de edición sobre la selección (renombrar exige exactamente un elemento). */
export interface EditHandlers {
  onNewFolder: () => void;
  onRename: () => void;
  onMove: () => void;
  onDelete: () => void;
}

/** La subida llega en la fase 4: visible con permiso editar, aún deshabilitada. */
function UploadButton() {
  return (
    <Button variant="secondary" disabled title={SOON}>
      <Upload aria-hidden="true" className="size-4" />
      Subir
    </Button>
  );
}

interface ToolbarProps {
  selected: number;
  /** Permiso editar en un share que no es de solo lectura. */
  canEdit: boolean;
  compact: boolean;
  folderEmpty: boolean;
  archivePending: boolean;
  onDownload: () => void;
  onDownloadFolder: () => void;
  edit: EditHandlers;
}

export function Toolbar({
  selected,
  canEdit,
  compact,
  folderEmpty,
  archivePending,
  onDownload,
  onDownloadFolder,
  edit,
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
      {canEdit && (
        <>
          <UploadButton />
          <Button variant="secondary" onClick={edit.onNewFolder}>
            <FolderPlus aria-hidden="true" className="size-4" />
            Nueva carpeta
          </Button>
          {/* En móvil, renombrar, mover y eliminar están en la barra de selección y en «⋯». */}
          {!compact && (
            <>
              <Button
                variant="secondary"
                onClick={edit.onRename}
                disabled={selected !== 1}
                title="Renombrar (F2)"
              >
                <Pencil aria-hidden="true" className="size-4" />
                Renombrar
              </Button>
              <Button variant="secondary" onClick={edit.onMove} disabled={selected === 0}>
                <FolderInput aria-hidden="true" className="size-4" />
                Mover
              </Button>
              <Button
                variant="secondary"
                onClick={edit.onDelete}
                disabled={selected === 0}
                title="Eliminar (Supr)"
              >
                <Trash2 aria-hidden="true" className="size-4" />
                Eliminar
              </Button>
            </>
          )}
        </>
      )}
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
  edit: EditHandlers;
}

/** Barra inferior de la selección en móvil. */
export function SelectionBar({
  selected,
  canEdit,
  archivePending,
  onDownload,
  onClear,
  edit,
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
          {selected === 1 && (
            <Button variant="secondary" onClick={edit.onRename}>
              <Pencil aria-hidden="true" className="size-4" />
              Renombrar
            </Button>
          )}
          <Button variant="secondary" onClick={edit.onMove}>
            <FolderInput aria-hidden="true" className="size-4" />
            Mover
          </Button>
          <Button variant="secondary" onClick={edit.onDelete}>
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
