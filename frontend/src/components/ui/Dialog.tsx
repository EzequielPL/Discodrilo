import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";

interface DialogProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Ancho máximo: `md` para formularios cortos, `lg` para selectores. */
  size?: "md" | "lg";
}

const SIZES = { md: "max-w-md", lg: "max-w-lg" };

/**
 * Diálogo modal sobre <dialog> nativo (foco atrapado, Escape y fondo inerte).
 * Se monta solo mientras está abierto: quien lo usa decide cuándo renderizarlo.
 * Al cerrarse devuelve el foco al elemento que lo tenía al abrirse.
 */
export function Dialog({ title, onClose, children, size = "md" }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  // Se captura al renderizar por primera vez: antes de que un hijo con autoFocus
  // mueva el foco dentro del diálogo.
  const [opener] = useState(() =>
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );

  // Efecto de layout: se abre antes de los efectos de los hijos, que así pueden
  // colocar el foco (o la selección de texto) sin que showModal la pise.
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) {
      dialog.showModal();
      // React aplica autoFocus al montar el hijo, cuando el <dialog> sigue cerrado
      // (no enfocable), y showModal enfoca el primer control: se corrige aquí.
      dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    }
    return () => {
      if (dialog?.open) dialog.close();
      if (opener?.isConnected) opener.focus();
    };
  }, [opener]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      className={`m-auto w-[calc(100%-2rem)] ${SIZES[size]} rounded-lg border border-line bg-surface p-0 text-fg backdrop:bg-black/50`}
    >
      <div className="flex flex-col gap-4 p-5">
        <h2 id={titleId} className="break-words text-lg font-semibold">
          {title}
        </h2>
        {children}
      </div>
    </dialog>
  );
}
