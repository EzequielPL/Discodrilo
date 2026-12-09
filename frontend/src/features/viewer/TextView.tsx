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

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex justify-end border-b border-line px-3 py-1">
        <button
          type="button"
          aria-pressed={wrap}
          onClick={() => setWrap((current) => !current)}
          className="inline-flex min-h-9 items-center gap-2 rounded-sm px-2 text-sm text-muted hover:bg-selection hover:text-fg aria-pressed:text-fg"
        >
          <WrapText aria-hidden="true" className="size-4" />
          Ajustar líneas
        </button>
      </div>
      <pre
        tabIndex={0}
        aria-label="Contenido del archivo"
        className={`min-h-0 flex-1 overflow-auto bg-surface p-4 font-mono text-sm leading-relaxed ${
          wrap ? "whitespace-pre-wrap break-words" : "whitespace-pre"
        }`}
      >
        {text.data}
      </pre>
    </div>
  );
}
