import { Download, FolderDown, FolderInput, FolderPlus, Pencil, Trash2, X } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/Button";

/** Acciones de edición sobre la selección (renombrar exige exactamente un elemento). */
export interface EditHandlers {
  onNewFolder: () => void;
  onRename: () => void;
  onMove: () => void;
  onDelete: () => void;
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
  /** Menú «Subir» (solo con editar; en móvil es el botón flotante). */
  upload?: ReactNode;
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
  upload,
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
          {!compact && upload}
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
  /** Deja sitio debajo para el panel de subidas minimizado. */
  raised?: boolean;
}

/** Barra inferior de la selección en móvil. */
export function SelectionBar({
  selected,
  canEdit,
  archivePending,
  onDownload,
  onClear,
  edit,
  raised = false,
}: SelectionBarProps) {
  return (
    <div
      role="region"
      aria-label="Selección"
      className={`fixed inset-x-0 ${raised ? "bottom-14" : "bottom-0"} z-20 flex flex-wrap items-center gap-2 border-t border-line bg-surface px-4 py-3`}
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
