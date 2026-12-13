import {
  Download,
  FolderDown,
  FolderInput,
  FolderPlus,
  Pencil,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/Button";

/** Acciones de edición sobre la selección (renombrar exige exactamente un elemento). */
export interface EditHandlers {
  onNewFolder: () => void;
  onRename: () => void;
  onMove: () => void;
  onDelete: () => void;
}

/** "1 seleccionado", "3 seleccionados". */
export function selectedText(count: number): string {
  return `${count} ${count === 1 ? "seleccionado" : "seleccionados"}`;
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
  onClear: () => void;
  edit: EditHandlers;
  /** Menú «Subir» (solo con editar; en móvil es el botón flotante). */
  upload?: ReactNode;
}

/**
 * Barra del explorador: «Subir» (único botón primario), «Nueva carpeta» (solo
 * con editar; en móvil sigue dentro del botón flotante «Subir», ADR 0027 §62) y
 * «Descargar carpeta».
 * Las acciones sobre la selección solo aparecen cuando hay algo seleccionado:
 * en escritorio, a continuación, como barra contextual; en móvil, en la barra
 * inferior (SelectionBar). El recuento se anuncia desde una región viva que
 * existe siempre, para que los lectores de pantalla lo lean al cambiar.
 */
export function Toolbar({
  selected,
  canEdit,
  compact,
  folderEmpty,
  archivePending,
  onDownload,
  onDownloadFolder,
  onClear,
  edit,
  upload,
}: ToolbarProps) {
  const inline = !compact && selected > 0;
  return (
    <div role="toolbar" aria-label="Acciones" className="flex min-h-10 flex-wrap items-center gap-2 sm:min-h-12">
      {canEdit && !compact && (
        <>
          {upload}
          {/* Con selección se oculta: deja sitio a la barra contextual, que así
              sigue en la misma línea a 1440 px (§22, §62). */}
          {selected === 0 && (
            <Button variant="secondary" onClick={edit.onNewFolder}>
              <FolderPlus aria-hidden="true" className="size-4" />
              Nueva carpeta
            </Button>
          )}
        </>
      )}
      <Button
        variant="secondary"
        onClick={onDownloadFolder}
        disabled={folderEmpty || archivePending}
      >
        <FolderDown aria-hidden="true" className="size-4" />
        Descargar carpeta
      </Button>
      {/* Siempre montado (vacío sin selección): contiene la región viva del recuento. */}
      <div
        role={inline ? "group" : undefined}
        aria-label={inline ? "Selección" : undefined}
        className={
          inline
            ? "flex flex-wrap items-center gap-2 rounded-md bg-selection py-1 pl-1 pr-2 sm:ml-auto"
            : "contents"
        }
      >
        {inline && (
          <Button variant="ghost" onClick={onClear} aria-label="Quitar selección" className="px-3">
            <X aria-hidden="true" className="size-4" />
          </Button>
        )}
        <p aria-live="polite" className={inline ? "mr-1 text-sm font-medium" : "sr-only"}>
          {selected > 0 && selectedText(selected)}
        </p>
        {inline && (
          <SelectionActions
            selected={selected}
            canEdit={canEdit}
            archivePending={archivePending}
            onDownload={onDownload}
            edit={edit}
          />
        )}
      </div>
    </div>
  );
}

interface SelectionActionsProps {
  selected: number;
  canEdit: boolean;
  archivePending: boolean;
  onDownload: () => void;
  edit: EditHandlers;
}

/** Descargar, Renombrar (con un solo elemento), Mover y Eliminar, en escritorio. */
function SelectionActions({
  selected,
  canEdit,
  archivePending,
  onDownload,
  edit,
}: SelectionActionsProps) {
  return (
    <>
      <Button
        variant="secondary"
        onClick={onDownload}
        pending={archivePending}
        pendingLabel="Preparando ZIP…"
      >
        <Download aria-hidden="true" className="size-4" />
        Descargar
      </Button>
      {canEdit && (
        <>
          {selected === 1 && (
            <Button variant="secondary" onClick={edit.onRename} title="Renombrar (F2)">
              <Pencil aria-hidden="true" className="size-4" />
              Renombrar
            </Button>
          )}
          <Button variant="secondary" onClick={edit.onMove}>
            <FolderInput aria-hidden="true" className="size-4" />
            Mover
          </Button>
          <Button variant="secondary" onClick={edit.onDelete} title="Eliminar (Supr)">
            <Trash2 aria-hidden="true" className="size-4" />
            Eliminar
          </Button>
        </>
      )}
    </>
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

/**
 * Barra inferior de la selección en móvil: una sola fila con «Quitar selección»,
 * el recuento y las acciones (icono sobre etiqueta corta, ≥ 44 px). El
 * recuento lo anuncia la región viva de la barra de herramientas.
 */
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
      className={`fixed inset-x-0 ${raised ? "bottom-14" : "bottom-0"} z-20 flex items-center gap-1 border-t border-line bg-surface px-2 py-1`}
    >
      <button
        type="button"
        onClick={onClear}
        aria-label="Quitar selección"
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-sm text-fg hover:bg-selection"
      >
        <X aria-hidden="true" className="size-5" />
      </button>
      <p className="min-w-6 shrink-0 text-base font-semibold tabular-nums">
        {selected}
        <span className="sr-only"> {selected === 1 ? "seleccionado" : "seleccionados"}</span>
      </p>
      <div className="ml-1 flex min-w-0 flex-1 justify-end gap-0.5">
        <BarButton
          icon={Download}
          label={archivePending ? "Preparando…" : "Descargar"}
          onClick={onDownload}
          busy={archivePending}
        />
        {canEdit && (
          <>
            {selected === 1 && <BarButton icon={Pencil} label="Renombrar" onClick={edit.onRename} />}
            <BarButton icon={FolderInput} label="Mover" onClick={edit.onMove} />
            <BarButton icon={Trash2} label="Eliminar" onClick={edit.onDelete} />
          </>
        )}
      </div>
    </div>
  );
}

function BarButton({
  icon: Icon,
  label,
  onClick,
  busy = false,
}: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  busy?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      aria-busy={busy || undefined}
      className="inline-flex min-h-12 min-w-11 max-w-20 flex-1 flex-col items-center justify-center gap-0.5 rounded-sm px-0.5 text-xs font-medium text-fg hover:bg-selection disabled:cursor-not-allowed disabled:opacity-60"
    >
      <Icon aria-hidden="true" className="size-5 shrink-0" />
      <span className="max-w-full truncate">{label}</span>
    </button>
  );
}
