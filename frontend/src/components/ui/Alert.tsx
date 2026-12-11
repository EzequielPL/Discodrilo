import { CircleAlert, CircleCheck, Info, TriangleAlert, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

type Tone = "error" | "warning" | "info" | "success";

const TONES: Record<Tone, { className: string; icon: LucideIcon; iconClass: string; label: string }> =
  {
    error: {
      className: "border-danger bg-danger-soft",
      icon: CircleAlert,
      iconClass: "text-danger",
      label: "Error",
    },
    warning: {
      className: "border-warning bg-warning-soft",
      icon: TriangleAlert,
      iconClass: "text-warning",
      label: "Atención",
    },
    // Antes `border-line bg-surface`: apenas se distinguía del fondo en tema claro.
    info: {
      className: "border-accent/60 bg-selection",
      icon: Info,
      iconClass: "text-accent",
      label: "Aviso",
    },
    success: {
      className: "border-accent bg-selection",
      icon: CircleCheck,
      iconClass: "text-accent",
      label: "Hecho",
    },
  };

interface AlertProps {
  tone?: Tone;
  children: ReactNode;
  className?: string;
}

/**
 * Mensaje en línea. Los errores usan role="alert" (se anuncian al aparecer);
 * el resto, role="status". El tono no depende solo del color: lleva un icono
 * distinto y una etiqueta para lectores de pantalla («Error:», «Aviso:»…).
 */
export function Alert({ tone = "info", children, className = "" }: AlertProps) {
  const { className: toneClass, icon: Icon, iconClass, label } = TONES[tone];
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={`flex items-start gap-2 rounded-sm border-l-4 px-3 py-2 text-sm text-fg ${toneClass} ${className}`}
    >
      <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${iconClass}`} />
      <div className="min-w-0 flex-1">
        <span className="sr-only">{label}: </span>
        {children}
      </div>
    </div>
  );
}
