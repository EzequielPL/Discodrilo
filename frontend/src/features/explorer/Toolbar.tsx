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
import { formatCount } from "@/lib/format";

/**
 * Con selección, la barra se queda en una sola línea a cualquier ancho de
 * escritorio (ADR 0027 §81): si creciera al seleccionar, la lista bajaría entre
 * los dos clics de un doble clic y el segundo caería en otra fila. Si no caben, las
 * etiquetas de sus acciones pasan a ser solo del lector de pantalla. Sin selección
 * tampoco puede partirse en dos líneas, o encogería: ceden la de «Descargar carpeta»
 * y después la de «Nueva carpeta».
 */
const FOLDER_LABEL = "@max-[20rem]:sr-only sm:@max-[44rem]:sr-only";
/** Entre medias, en móvil solo se ve «Descargar». */
const TODO_LABEL = "@max-[22rem]:sr-only";
const FOLDER_BUTTON = "max-sm:px-3! sm:@max-[44rem]:px-3!";
const NEW_FOLDER_LABEL = "@max-[36rem]:sr-only";
const NEW_FOLDER_BUTTON = "@max-[36rem]:px-3!";
const ACTION_LABEL = "@max-[49.5rem]:sr-only";
const ACTION_BUTTON = "@max-[49.5rem]:px-3! @max-[34rem]:px-2!";
/** «500 de 10.000 seleccionados» ocupa más: las etiquetas ceden antes (§157). */
const LONG_ACTION_LABEL = "@max-[55rem]:sr-only";
const LONG_ACTION_BUTTON = "@max-[55rem]:px-3! @max-[34rem]:px-2!";

/** Acciones de edición sobre la selección (renombrar exige exactamente un elemento). */
export interface EditHandlers {
  onNewFolder: () => void;
  onRename: () => void;
  onMove: () => void;
  onDelete: () => void;
}

/** "1 seleccionado", "3 seleccionados" o, con parte sin cargar, "500 de 10.000 seleccionados". */
export function selectedText(count: number, of: number | null): string {
  const noun = count === 1 ? "seleccionado" : "seleccionados";
  return `${formatCount(count)}${of === null ? "" : ` de ${formatCount(of)}`} ${noun}`;
}

interface ToolbarProps {
  selected: number;
  /** Elementos de la carpeta si no están todos cargados; si no, null (§157). */
  selectedOf: number | null;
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
  /** Orden y vista (faltan si no hay nada que ver). */
  listOptions?: ReactNode;
}

/**
 * Barra del explorador: «Subir» (único botón primario), «Nueva carpeta» (solo
 * con editar; en móvil sigue dentro del botón flotante «Subir», ADR 0027 §62) y
 * «Descargar carpeta» (en móvil, «Descargar todo»); a la derecha, el orden y la vista.
 * Las acciones sobre la selección solo aparecen cuando hay algo seleccionado:
 * en escritorio, como barra contextual en el sitio de esos dos; en móvil, en la barra
 * inferior (SelectionBar). El recuento se anuncia desde una región viva que
 * existe siempre, para que los lectores de pantalla lo lean al cambiar.
 */
export function Toolbar({
  selected,
  selectedOf,
  canEdit,
  compact,
  folderEmpty,
  archivePending,
  onDownload,
  onDownloadFolder,
  onClear,
  edit,
  upload,
  listOptions,
}: ToolbarProps) {
  const inline = !compact && selected > 0;
  const folderText = compact ? "Descargar todo" : "Descargar carpeta";
  return (
    // El contenedor (`@container`) crea su propio contexto de apilado: por encima de
    // la cabecera fija de la lista (z-10), para no tapar el menú «Subir».
    <div className="relative z-20 @container">
      <div
        role="toolbar"
        aria-label="Acciones"
        className={`flex min-h-10 items-center gap-2 sm:min-h-12 ${inline || compact ? "" : "flex-wrap"}`}
      >
        {canEdit && !compact && (
          <>
            {upload}
            {/* Con selección se oculta: deja sitio a la barra contextual (§22, §62). */}
            {selected === 0 && (
              <Button
                variant="secondary"
                onClick={edit.onNewFolder}
                title="Nueva carpeta"
                className={NEW_FOLDER_BUTTON}
              >
                <FolderPlus aria-hidden="true" className="size-4 shrink-0" />
                <span className={NEW_FOLDER_LABEL}>Nueva carpeta</span>
              </Button>
            )}
          </>
        )}
        {/* Con selección solo queda su «Descargar»: dos se confundían (§143, §149). */}
        {selected === 0 && (
          <Button
            variant="secondary"
            onClick={onDownloadFolder}
            disabled={folderEmpty || archivePending}
            title={folderText}
            className={FOLDER_BUTTON}
          >
            <FolderDown aria-hidden="true" className="size-4 shrink-0" />
            <span className={FOLDER_LABEL}>
              {compact ? (
                <>
                  Descargar<span className={TODO_LABEL}> todo</span>
                </>
              ) : (
                folderText
              )}
            </span>
          </Button>
        )}
        {/* Siempre montado (vacío sin selección): contiene la región viva del recuento. */}
        <div
          role={inline ? "group" : undefined}
          aria-label={inline ? "Selección" : undefined}
          className={
            inline
              ? "ml-auto flex items-center gap-1 rounded-sm bg-selection py-1 pl-1 pr-2 @min-[49.5rem]:gap-2"
              : "contents"
          }
        >
          {inline && (
            <Button variant="ghost" onClick={onClear} aria-label="Quitar selección" className="px-3 @max-[34rem]:px-2!">
              <X aria-hidden="true" className="size-4" />
            </Button>
          )}
          <p
            aria-live="polite"
            className={inline ? "mr-1 whitespace-nowrap text-sm font-medium tabular-nums" : "sr-only"}
          >
            {selected > 0 && selectedText(selected, selectedOf)}
          </p>
          {inline && (
            <SelectionActions
              selected={selected}
              long={selectedOf !== null}
              canEdit={canEdit}
              archivePending={archivePending}
              onDownload={onDownload}
              edit={edit}
            />
          )}
        </div>
        {!inline && listOptions && (
          <div className="ml-auto flex shrink-0 items-center gap-2">{listOptions}</div>
        )}
      </div>
    </div>
  );
}

interface SelectionActionsProps {
  selected: number;
  /** El recuento va con el total de la carpeta y deja menos sitio. */
  long: boolean;
  canEdit: boolean;
  archivePending: boolean;
  onDownload: () => void;
  edit: EditHandlers;
}

/** Descargar, Renombrar (con un solo elemento), Mover y Eliminar, en escritorio. */
function SelectionActions({
  selected,
  long,
  canEdit,
  archivePending,
  onDownload,
  edit,
}: SelectionActionsProps) {
  return (
    <>
      <ActionButton
        icon={Download}
        label={archivePending ? "Preparando…" : "Descargar"}
        onClick={onDownload}
        busy={archivePending}
        long={long}
      />
      {canEdit && (
        <>
          {selected === 1 && (
            <ActionButton
              icon={Pencil}
              label="Renombrar"
              title="Renombrar (F2)"
              onClick={edit.onRename}
            />
          )}
          <ActionButton icon={FolderInput} label="Mover" onClick={edit.onMove} long={long} />
          <ActionButton
            icon={Trash2}
            label="Eliminar"
            title="Eliminar (Supr)"
            onClick={edit.onDelete}
            long={long}
          />
        </>
      )}
    </>
  );
}

/** Acción de la selección en escritorio: icono y etiqueta, o solo el icono si no cabe. */
function ActionButton({
  icon: Icon,
  label,
  title = label,
  onClick,
  busy = false,
  long = false,
}: {
  icon: LucideIcon;
  label: string;
  title?: string;
  onClick: () => void;
  busy?: boolean;
  long?: boolean;
}) {
  return (
    <Button
      variant="secondary"
      onClick={onClick}
      title={title}
      disabled={busy}
      aria-busy={busy || undefined}
      className={long ? LONG_ACTION_BUTTON : ACTION_BUTTON}
    >
      <Icon aria-hidden="true" className="size-4" />
      <span className={long ? LONG_ACTION_LABEL : ACTION_LABEL}>{label}</span>
    </Button>
  );
}

interface SelectionBarProps {
  selected: number;
  selectedOf: number | null;
  canEdit: boolean;
  archivePending: boolean;
  onDownload: () => void;
  onClear: () => void;
  edit: EditHandlers;
}

/**
 * Barra inferior de la selección en móvil: una sola fila con «Quitar selección»,
 * el recuento y las acciones (icono sobre etiqueta corta, ≥ 44 px). El
 * recuento lo anuncia la región viva de la barra de herramientas. Va encima del
 * panel de subidas si se ve.
 */
export function SelectionBar({
  selected,
  selectedOf,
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
      data-selection-bar=""
      // Sobre el panel de subidas; con el cocodrilo, abajo, y es él quien sube (§95).
      className="fixed inset-x-0 bottom-[max(var(--upload-panel-space,0px),var(--nav-space))] [html:has([data-upload-panel=croc])_&]:bottom-(--nav-space) z-20 flex items-center gap-1 border-t border-line bg-surface px-2 py-1"
    >
      <button
        type="button"
        onClick={onClear}
        aria-label="Quitar selección"
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-sm text-fg hover:bg-selection"
      >
        <X aria-hidden="true" className="size-5" />
      </button>
      <p className="min-w-6 shrink-0 text-base leading-tight font-semibold tabular-nums">
        {formatCount(selected)}
        {selectedOf !== null && (
          <span className="block text-xs font-normal text-muted"> de {formatCount(selectedOf)}</span>
        )}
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
      className="inline-flex min-h-12 min-w-11 max-w-20 flex-1 flex-col items-center justify-center gap-0.5 rounded-sm px-0.5 text-xs font-medium text-fg hover:bg-selection disabled:opacity-60"
    >
      <Icon aria-hidden="true" className="size-5 shrink-0" />
      <span className="max-w-full truncate">{label}</span>
    </button>
  );
}
