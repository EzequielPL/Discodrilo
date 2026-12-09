import { useState } from "react";
import { Fallback } from "./Fallback";

interface ImageViewProps {
  url: string;
  name: string;
  onDownload: () => void;
}

/**
 * Imagen con `object-fit: contain`. El SVG también va en `<img>` (nunca inline,
 * `<object>` ni `<iframe>`): así el navegador no ejecuta sus scripts (ADR 0027 §4).
 * Quien lo usa le pone `key` por archivo para reiniciar el estado de carga.
 */
export function ImageView({ url, name, onDownload }: ImageViewProps) {
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");

  if (state === "error") {
    return (
      <Fallback title="No se pudo mostrar la imagen" tone="error" onDownload={onDownload}>
        Puede que el archivo esté dañado o que tu navegador no admita este formato.
      </Fallback>
    );
  }

  return (
    <div className="relative flex min-h-0 flex-1 items-center justify-center p-2 sm:p-4">
      {state === "loading" && (
        <p role="status" className="absolute text-sm text-muted">
          Cargando imagen…
        </p>
      )}
      <img
        src={url}
        alt={name}
        decoding="async"
        onLoad={() => setState("ready")}
        onError={() => setState("error")}
        className={`max-h-full max-w-full object-contain ${state === "loading" ? "opacity-0" : ""}`}
      />
    </div>
  );
}
