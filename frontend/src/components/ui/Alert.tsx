import type { ReactNode } from "react";

type Tone = "error" | "warning" | "info" | "success";

const TONES: Record<Tone, { className: string; label: string }> = {
  error: { className: "border-danger bg-danger-soft", label: "Error" },
  warning: { className: "border-warning bg-warning-soft", label: "Atención" },
  info: { className: "border-line bg-surface", label: "Aviso" },
  success: { className: "border-accent bg-selection", label: "Hecho" },
};

interface AlertProps {
  tone?: Tone;
  children: ReactNode;
  className?: string;
}

/**
 * Mensaje en línea. Los errores usan role="alert" (se anuncian al aparecer);
 * el resto, role="status". El tono no depende solo del color: lleva una etiqueta.
 */
export function Alert({ tone = "info", children, className = "" }: AlertProps) {
  const { className: toneClass, label } = TONES[tone];
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={`rounded-sm border-l-4 px-3 py-2 text-sm text-fg ${toneClass} ${className}`}
    >
      <strong className="mr-1 font-semibold">{label}:</strong>
      {children}
    </div>
  );
}
