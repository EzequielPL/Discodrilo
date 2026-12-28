import { Download, FileQuestion, TriangleAlert, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { EmptyState, ErrorState } from "@/components/ui/EmptyState";

interface FallbackProps {
  title: string;
  children?: ReactNode;
  /** Sin descarga (p. ej. el archivo ya no existe). */
  onDownload?: () => void;
  /**
   * `info`: no hay vista previa (anunciado como `status`); `missing`: el archivo
   * no está, como «Esta carpeta no existe» del explorador; `error`: fallo real.
   */
  tone?: "info" | "missing" | "error";
  icon?: LucideIcon;
}

/**
 * Mensaje centrado en el visor con la descarga como alternativa, con la
 * maquetación común de estados (ADR 0027 §71). El botón va en secundario: el
 * «Descargar» principal es el de la barra (§121).
 */
export function Fallback({ title, children, onDownload, tone = "info", icon }: FallbackProps) {
  const props = {
    as: "h3" as const,
    title,
    description: children,
    actions: onDownload && (
      <Button variant="secondary" onClick={onDownload}>
        <Download aria-hidden="true" className="size-4" />
        Descargar
      </Button>
    ),
    className: "m-auto w-[calc(100%-2rem)] max-w-md",
  };
  if (tone === "info") {
    return <EmptyState {...props} icon={icon ?? FileQuestion} role="status" border="solid" />;
  }
  return (
    <ErrorState
      {...props}
      icon={icon ?? TriangleAlert}
      tone={tone === "missing" ? "neutral" : "error"}
    />
  );
}

/** Indicador de carga dentro del visor. */
export function ViewerLoading({ label = "Cargando vista previa…" }: { label?: string }) {
  return (
    <p role="status" className="m-auto p-6 text-sm text-muted">
      {label}
    </p>
  );
}
