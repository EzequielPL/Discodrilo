import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

type Tone = "neutral" | "accent" | "warning";

// Texto sobre fondo suave, AA en claro y oscuro (DESIGN_SYSTEM, ADR 0027 §38):
// `muted`/`surface` 5.88 · 5.81; `accent`/`selection` 4.97 · 7.55;
// `warning`/`warning-soft` ≥ 5.37 · ≥ 8.32. El borde es decorativo.
const TONES: Record<Tone, string> = {
  neutral: "border-line bg-surface text-muted",
  accent: "border-accent/60 bg-selection text-accent",
  warning: "border-warning/60 bg-warning-soft text-warning",
};

export function Badge({
  tone = "neutral",
  icon: Icon,
  children,
}: {
  tone?: Tone;
  /** Icono decorativo: el estado no depende solo del color. */
  icon?: LucideIcon;
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-sm border px-2 py-0.5 text-xs font-medium ${TONES[tone]}`}
    >
      {Icon && <Icon aria-hidden="true" className="size-3.5 shrink-0" />}
      {children}
    </span>
  );
}
