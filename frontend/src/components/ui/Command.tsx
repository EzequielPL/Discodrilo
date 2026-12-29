import { useId, useRef, useState } from "react";
import { writeClipboard } from "@/lib/clipboard";
import { Button } from "./Button";

/** Caracteres por línea en un móvil, para los navegadores sin `field-sizing`. */
const COLUMNS = 32;

interface CommandProps {
  label: string;
  text: string;
  /** Unas pocas líneas y el resto al desplazar: para lo que se copia sin leerlo. */
  short?: boolean;
}

/** Texto para copiar y pegar en una terminal o un archivo, con su botón. */
export function Command({ label, text, short = false }: CommandProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [copied, setCopied] = useState<"ok" | "failed" | null>(null);
  const statusId = useId();
  const rows = text
    .split("\n")
    .reduce((total, line) => total + Math.ceil(line.length / COLUMNS), 0);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
        <textarea
          ref={ref}
          readOnly
          aria-label={label}
          aria-describedby={statusId}
          value={text}
          rows={rows}
          onFocus={(event) => event.currentTarget.select()}
          className={`min-h-10 min-w-0 resize-none rounded-sm border border-control bg-bg px-3 py-2 font-mono text-xs/5 wrap-anywhere text-fg field-sizing-content sm:flex-1 ${short ? "max-h-24" : ""}`}
        />
        <Button
          variant="secondary"
          aria-label={`Copiar: ${label}`}
          className="self-end sm:self-auto"
          onClick={() => {
            void writeClipboard(text, ref.current).then((ok) => setCopied(ok ? "ok" : "failed"));
          }}
        >
          Copiar
        </Button>
      </div>
      <p id={statusId} aria-live="polite" className="text-xs text-muted empty:hidden">
        {copied === "ok" && "Copiado."}
        {copied === "failed" && "No se pudo copiar. Selecciona el texto y cópialo a mano."}
      </p>
    </div>
  );
}
