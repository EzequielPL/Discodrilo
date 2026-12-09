import { Download, FileQuestion, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/Button";

interface FallbackProps {
  title: string;
  children?: ReactNode;
  /** Sin descarga (p. ej. el archivo ya no existe). */
  onDownload?: () => void;
  tone?: "info" | "error";
}

/** Mensaje centrado en el visor con la descarga como alternativa. */
export function Fallback({ title, children, onDownload, tone = "info" }: FallbackProps) {
  const Icon = tone === "error" ? TriangleAlert : FileQuestion;
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className="m-auto flex max-w-md flex-col items-center gap-3 p-6 text-center"
    >
      <Icon aria-hidden="true" className={`size-10 ${tone === "error" ? "text-danger" : "text-muted"}`} />
      <h3 className="text-base font-semibold">{title}</h3>
      {children && <p className="text-sm text-muted">{children}</p>}
      {onDownload && (
        <Button onClick={onDownload}>
          <Download aria-hidden="true" className="size-4" />
          Descargar
        </Button>
      )}
    </div>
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
