import { ChevronDown, FileUp, FolderPlus, FolderUp, Upload } from "lucide-react";
import { useEffect, useRef, type ChangeEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { useMenuButton } from "@/components/ui/menu";
import { fromFileList, type Picked } from "./files";

interface UploadMenuProps {
  onPicked: (picked: Picked) => void;
  /** Plan en curso: el botón queda ocupado. */
  pending?: boolean;
  /**
   * `toolbar`: botón de la barra; `fab`: botón flotante del navegador móvil;
   * `link`: «Subir ▾» con aspecto de enlace dentro de un texto (carpeta vacía).
   */
  variant?: "toolbar" | "fab" | "link";
  /** Añade «Crear carpeta» al final del menú (botón flotante del explorador móvil). */
  onNewFolder?: () => void;
}

/**
 * Menú «Subir» con «Archivos» y «Carpeta» (§7). Cada opción abre un selector
 * nativo: `multiple` para archivos y `webkitdirectory` para una carpeta completa.
 * En el botón flotante del explorador móvil incluye además «Crear carpeta»: todo
 * lo que añade contenido está en el único botón primario, y cada opción lleva su verbo
 * para que «Carpeta» no sean dos cosas (ADR 0027 §148). En escritorio «Nueva carpeta» es
 * un botón aparte de la barra (§62).
 */
export function UploadMenu({
  onPicked,
  pending = false,
  variant = "toolbar",
  onNewFolder,
}: UploadMenuProps) {
  const { open, close, buttonRef, menuRef, buttonProps, menuProps } = useMenuButton();
  const filesRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);

  // React no tipa `webkitdirectory`: se pone como atributo.
  useEffect(() => {
    folderRef.current?.setAttribute("webkitdirectory", "");
  }, []);

  function pick(input: HTMLInputElement | null) {
    close();
    input?.click();
  }

  function newFolder() {
    // El foco vuelve antes al botón: el diálogo lo devolverá ahí al cerrarse.
    close();
    onNewFolder?.();
  }

  function onChange(event: ChangeEvent<HTMLInputElement>) {
    const list = event.target.files;
    const picked = list ? fromFileList(list) : { files: [], excluded: 0 };
    // Se vacía para que elegir lo mismo otra vez vuelva a disparar el cambio.
    event.target.value = "";
    if (picked.files.length > 0 || picked.excluded > 0) onPicked(picked);
  }

  const fab = variant === "fab";
  const link = variant === "link";

  return (
    <div
      className={
        fab
          ? // Encima del panel de subidas, con transform (no anima `bottom`: evita
            // recalcular el diseño).
            "fixed right-4 bottom-4 z-20 translate-y-[calc(-1*max(var(--upload-panel-space,0px),var(--nav-space)))] transition-transform duration-150"
          : link
            ? "relative inline-block"
            : "relative"
      }
    >
      {link ? (
        <button
          type="button"
          ref={buttonRef}
          {...buttonProps}
          disabled={pending}
          aria-busy={pending || undefined}
          // El nombre empieza por el texto visible (WCAG 2.5.3) y dice qué abre.
          aria-label="Subir archivos o carpetas"
          className="inline-flex items-center gap-0.5 rounded-sm font-semibold text-accent underline underline-offset-4 hover:text-accent-strong disabled:opacity-60"
        >
          Subir
          <ChevronDown aria-hidden="true" className="size-4" />
        </button>
      ) : fab ? (
        <button
          type="button"
          ref={buttonRef}
          {...buttonProps}
          disabled={pending}
          aria-busy={pending || undefined}
          aria-label={pending ? "Preparando la subida…" : "Subir"}
          className="inline-flex size-14 items-center justify-center rounded-full bg-accent text-on-accent shadow-lg hover:bg-accent-strong disabled:opacity-60"
        >
          <Upload aria-hidden="true" className="size-6" />
        </button>
      ) : (
        <Button ref={buttonRef} {...buttonProps} pending={pending} pendingLabel="Preparando…">
          <Upload aria-hidden="true" className="size-4" />
          Subir
        </Button>
      )}
      {open && (
        <div
          ref={menuRef}
          {...menuProps}
          aria-label="Subir"
          className={`absolute z-30 flex min-w-44 flex-col rounded-md border border-line bg-surface p-1 shadow-lg ${
            fab ? "bottom-full right-0 mb-2" : "left-0 top-full mt-1 text-left"
          }`}
        >
          <MenuItem icon={<FileUp aria-hidden="true" className="size-4" />} onSelect={() => pick(filesRef.current)}>
            {fab ? "Subir archivos" : "Archivos"}
          </MenuItem>
          <MenuItem icon={<FolderUp aria-hidden="true" className="size-4" />} onSelect={() => pick(folderRef.current)}>
            {fab ? "Subir carpeta" : "Carpeta"}
          </MenuItem>
          {onNewFolder && (
            <>
              <div role="separator" className="my-1 h-px bg-line" />
              <MenuItem icon={<FolderPlus aria-hidden="true" className="size-4" />} onSelect={newFolder}>
                Crear carpeta
              </MenuItem>
            </>
          )}
        </div>
      )}
      <input
        ref={filesRef}
        type="file"
        multiple
        hidden
        tabIndex={-1}
        // Solo los de la barra y el botón flotante: el de la carpeta vacía es una copia.
        data-testid={link ? undefined : "subir-archivos"}
        onChange={onChange}
      />
      <input
        ref={folderRef}
        type="file"
        multiple
        hidden
        tabIndex={-1}
        data-testid={link ? undefined : "subir-carpeta"}
        onChange={onChange}
      />
    </div>
  );
}

function MenuItem({
  icon,
  onSelect,
  children,
}: {
  icon: ReactNode;
  onSelect: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      onClick={onSelect}
      className="flex min-h-11 items-center gap-2 rounded-sm px-3 text-left text-sm text-fg hover:bg-selection focus-visible:bg-selection"
    >
      {icon}
      {children}
    </button>
  );
}
