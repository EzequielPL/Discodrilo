import { useQuery } from "@tanstack/react-query";
import { WrapText } from "lucide-react";
import { useState } from "react";
import { fetchPreview, isApiError } from "@/lib/api";
import { Fallback, ViewerLoading } from "./Fallback";

interface TextViewProps {
  shareId: string;
  path: string;
  onDownload: () => void;
}

/** Bytes → texto UTF-8; los bytes inválidos se sustituyen por U+FFFD (ADR 0027 §6). */
export function decodeText(bytes: ArrayBuffer): string {
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

/** Texto plano en `<pre>`, sin resaltado, con ajuste de líneas opcional. */
export function TextView({ shareId, path, onDownload }: TextViewProps) {
  const [wrap, setWrap] = useState(true);
  const text = useQuery({
    queryKey: ["preview-text", shareId, path],
    queryFn: async ({ signal }) => decodeText(await fetchPreview(shareId, path, signal)),
    // Hasta 1 MiB por archivo: no se guarda en caché al cerrar.
    gcTime: 0,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: false,
  });

  if (text.isPending) return <ViewerLoading />;
  if (text.isError) {
    const error = text.error;
    if (isApiError(error, "PAYLOAD_TOO_LARGE")) {
      return (
        <Fallback title="Demasiado grande para previsualizar (más de 1 MiB)" onDownload={onDownload}>
          Descárgalo para verlo completo.
        </Fallback>
      );
    }
    if (isApiError(error, "UNSUPPORTED_FILE_TYPE")) {
      return <Fallback title="No se puede previsualizar" onDownload={onDownload} />;
    }
    return (
      <Fallback title="No se pudo cargar el texto" tone="error" onDownload={onDownload}>
        {error instanceof Error ? error.message : null}
      </Fallback>
    );
  }
  // Una zona en blanco parecería un fallo. La descarga sigue en la barra del visor.
  if (text.data === "") return <Fallback title="El archivo está vacío" />;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex justify-end border-b border-line px-3 py-1">
        {/* Interruptor: el estado se ve por la posición del botón (y el color),
            no solo por el color del texto (ADR 0027, precisión 36). */}
        <button
          type="button"
          role="switch"
          aria-checked={wrap}
          onClick={() => setWrap((current) => !current)}
          className="group inline-flex min-h-11 items-center gap-2 rounded-sm px-2 text-sm text-fg hover:bg-selection sm:min-h-9"
        >
          <WrapText aria-hidden="true" className="size-4 text-muted" />
          Ajustar líneas
          <span
            aria-hidden="true"
            className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-control bg-surface transition-colors group-aria-checked:border-accent group-aria-checked:bg-accent motion-reduce:transition-none"
          >
            <span className="absolute left-0.5 size-3.5 rounded-full bg-control transition-transform group-aria-checked:translate-x-4 group-aria-checked:bg-on-accent motion-reduce:transition-none" />
          </span>
        </button>
      </div>
      {/* Con líneas ajustadas, columna centrada de 56,25rem como el PDF (§32, §50):
          el margen lateral crece con la ventana, así el fondo y la barra de
          desplazamiento siguen a todo el ancho. Sin ajustar, todo el ancho (§69). */}
      <pre
        tabIndex={0}
        aria-label="Contenido del archivo"
        className={`min-h-0 flex-1 overflow-auto bg-surface -outline-offset-2 py-4 font-mono text-sm leading-relaxed ${
          wrap ? "px-[max(1rem,calc((100%_-_56.25rem)/2))] whitespace-pre-wrap break-words" : "px-4 whitespace-pre"
        }`}
      >
        {text.data}
      </pre>
    </div>
  );
}
