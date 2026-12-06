import type { ReactNode } from "react";

type Tone = "neutral" | "accent" | "warning";

const TONES: Record<Tone, string> = {
  neutral: "border-line text-muted",
  accent: "border-accent text-accent",
  warning: "border-warning text-warning",
};

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span
      className={`inline-flex items-center rounded-sm border px-2 py-0.5 text-xs font-medium ${TONES[tone]}`}
    >
      {children}
    </span>
  );
}
