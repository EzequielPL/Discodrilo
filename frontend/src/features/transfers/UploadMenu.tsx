import { ChevronDown, FileUp, FolderPlus, FolderUp, Upload } from "lucide-react";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Button } from "@/components/ui/Button";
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
  /** Desplaza el botón flotante para no tapar el panel de subidas minimizado. */
  raised?: boolean;
  /** Añade «Nueva carpeta» al final del menú (botón flotante del explorador móvil). */
  onNewFolder?: () => void;
}

/**
 * Menú «Subir» con «Archivos» y «Carpeta» (§7). Cada opción abre un selector
 * nativo: `multiple` para archivos y `webkitdirectory` para una carpeta completa.
 * En el botón flotante del explorador móvil incluye además «Nueva carpeta»: todo
 * lo que añade contenido está en el único botón primario. En escritorio «Nueva
 * carpeta» es un botón aparte de la barra (ADR 0027 §62).
 */
export function UploadMenu({
  onPicked,
  pending = false,
  variant = "toolbar",
  raised = false,
  onNewFolder,
}: UploadMenuProps) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const filesRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);

  // React no tipa `webkitdirectory`: se pone como atributo.
  useEffect(() => {
    folderRef.current?.setAttribute("webkitdirectory", "");
  }, []);

  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (!menuRef.current?.contains(target) && !buttonRef.current?.contains(target)) {
        setOpen(false);
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  function close() {
    setOpen(false);
    buttonRef.current?.focus();
  }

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

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const items = [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const index = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      close();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      items[(index + step + items.length) % items.length]?.focus();
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      items[event.key === "Home" ? 0 : items.length - 1]?.focus();
    }
  }

  const fab = variant === "fab";
  const link = variant === "link";
  const trigger = {
    ref: buttonRef,
    "aria-haspopup": "menu" as const,
    "aria-expanded": open,
    "aria-controls": open ? menuId : undefined,
    onClick: () => setOpen((value) => !value),
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        setOpen(true);
      }
    },
  };

  return (
    <div
      className={
        fab
          ? // Se eleva con transform (no anima `bottom`: evita recalcular el diseño).
            `fixed right-4 bottom-4 z-20 transition-transform duration-150 ${raised ? "-translate-y-16" : ""}`
          : link
            ? "relative inline-block"
            : "relative"
      }
    >
      {link ? (
        <button
          type="button"
          {...trigger}
          disabled={pending}
          aria-busy={pending || undefined}
          // El nombre empieza por el texto visible (WCAG 2.5.3) y dice qué abre.
          aria-label="Subir archivos o carpetas"
          className="inline-flex items-center gap-0.5 rounded-sm font-semibold text-accent underline underline-offset-4 hover:text-accent-strong disabled:cursor-not-allowed disabled:opacity-60"
        >
          Subir
          <ChevronDown aria-hidden="true" className="size-4" />
        </button>
      ) : fab ? (
        <button
          type="button"
          {...trigger}
          disabled={pending}
          aria-busy={pending || undefined}
          aria-label={pending ? "Preparando la subida…" : "Subir"}
          className="inline-flex size-14 items-center justify-center rounded-full bg-accent text-on-accent shadow-lg hover:bg-accent-strong disabled:opacity-60"
        >
          <Upload aria-hidden="true" className="size-6" />
        </button>
      ) : (
        <Button {...trigger} pending={pending} pendingLabel="Preparando…">
          <Upload aria-hidden="true" className="size-4" />
          Subir
        </Button>
      )}
      {open && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label="Subir"
          onKeyDown={onKeyDown}
          className={`absolute z-30 flex min-w-44 flex-col rounded-md border border-line bg-surface p-1 shadow-lg ${
            fab ? "bottom-full right-0 mb-2" : "left-0 top-full mt-1 text-left"
          }`}
        >
          <MenuItem icon={<FileUp aria-hidden="true" className="size-4" />} onSelect={() => pick(filesRef.current)}>
            Archivos
          </MenuItem>
          <MenuItem icon={<FolderUp aria-hidden="true" className="size-4" />} onSelect={() => pick(folderRef.current)}>
            Carpeta
          </MenuItem>
          {onNewFolder && (
            <>
              <div role="separator" className="my-1 h-px bg-line" />
              <MenuItem icon={<FolderPlus aria-hidden="true" className="size-4" />} onSelect={newFolder}>
                Nueva carpeta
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
