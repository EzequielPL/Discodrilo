import { useId } from "react";

interface SwitchProps {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Guardando el cambio: no admite otro hasta que acabe. */
  pending?: boolean;
}

/** Mismo interruptor que «Ajustar líneas» del visor (ADR 0027 §36), con su explicación. */
export function Switch({ label, hint, checked, onChange, pending = false }: SwitchProps) {
  const labelId = useId();
  const hintId = useId();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={labelId}
      aria-describedby={hintId}
      aria-busy={pending || undefined}
      onClick={() => {
        if (!pending) onChange(!checked);
      }}
      className="group flex min-h-11 w-full items-center justify-between gap-4 rounded-sm text-left text-sm"
    >
      <span className="flex flex-col gap-1">
        <span id={labelId} className="font-medium">
          {label}
        </span>
        <span id={hintId} className="max-w-prose text-muted">
          {hint}
        </span>
      </span>
      <span
        aria-hidden="true"
        className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-control bg-surface transition-colors group-aria-checked:border-accent group-aria-checked:bg-accent"
      >
        <span className="absolute left-0.5 size-3.5 rounded-full bg-control transition-transform group-aria-checked:translate-x-4 group-aria-checked:bg-on-accent" />
      </span>
    </button>
  );
}
