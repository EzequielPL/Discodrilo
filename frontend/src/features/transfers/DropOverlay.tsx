import { Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useToast } from "@/components/ui/Toast";
import { hasFiles } from "./fileDrop";
import { collectDropped, entriesFromDataTransfer, type Picked } from "./files";

/**
 * Overlay de arrastrar y soltar (§7). Solo se monta con permiso `editar` en un
 * share escribible: sin él, arrastrar archivos no muestra nada (y
 * `blockStrayFileDrops` impide que el navegador abra lo soltado). Acepta archivos
 * y carpetas (se recorren con `webkitGetAsEntry`).
 */
export function DropOverlay({
  destination,
  onDrop,
}: {
  /** Ruta legible del destino: «share › carpeta › subcarpeta» (ADR 0027 §47). */
  destination: string;
  onDrop: (picked: Picked) => void;
}) {
  const [active, setActive] = useState(false);
  const depth = useRef(0);
  const toast = useToast();
  const onDropRef = useRef(onDrop);
  const toastRef = useRef(toast);

  useEffect(() => {
    onDropRef.current = onDrop;
    toastRef.current = toast;
  });

  useEffect(() => {
    function onDragEnter(event: DragEvent) {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth.current += 1;
      setActive(true);
    }
    function onDragOver(event: DragEvent) {
      if (!hasFiles(event)) return;
      // Sin esto el navegador abriría el archivo en lugar de soltarlo aquí.
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    }
    function onDragLeave(event: DragEvent) {
      if (!hasFiles(event)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setActive(false);
    }
    function onDropEvent(event: DragEvent) {
      if (!hasFiles(event) || !event.dataTransfer) return;
      event.preventDefault();
      depth.current = 0;
      setActive(false);
      // Las entradas solo están disponibles durante el evento.
      const roots = entriesFromDataTransfer(event.dataTransfer);
      collectDropped(roots).then(
        (picked) => {
          if (picked.files.length > 0 || picked.excluded > 0) onDropRef.current(picked);
        },
        // El navegador no pudo leer algo (sin permiso, o se movió mientras se soltaba).
        () =>
          toastRef.current.error(
            "No se pudo leer lo que soltaste, así que no se subió nada. Comprueba que los archivos siguen ahí y que puedes abrirlos.",
          ),
      );
    }
    document.addEventListener("dragenter", onDragEnter);
    document.addEventListener("dragover", onDragOver);
    document.addEventListener("dragleave", onDragLeave);
    document.addEventListener("drop", onDropEvent);
    return () => {
      document.removeEventListener("dragenter", onDragEnter);
      document.removeEventListener("dragover", onDragOver);
      document.removeEventListener("dragleave", onDragLeave);
      document.removeEventListener("drop", onDropEvent);
    };
  }, []);

  if (!active) return null;
  return createPortal(
    <div
      data-testid="overlay-arrastre"
      className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-bg/80 p-6"
    >
      <div className="flex w-full max-w-md flex-col items-center gap-3 rounded-lg border-2 border-dashed border-accent bg-surface px-8 py-10 text-center">
        <Upload aria-hidden="true" className="size-10 text-accent" />
        <p className="text-lg font-semibold">Suelta para subir</p>
        <p className="max-w-full break-words text-sm text-muted">
          a <span className="font-medium text-fg">{destination}</span>
        </p>
        <p className="text-xs text-muted">Archivos y carpetas completas</p>
      </div>
    </div>,
    document.body,
  );
}
