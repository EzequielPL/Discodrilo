import type { ButtonHTMLAttributes } from "react";

type Variant = "primary" | "secondary" | "danger" | "ghost";

const VARIANTS: Record<Variant, string> = {
  primary: "bg-accent font-semibold text-on-accent hover:bg-accent-strong border-transparent",
  // Fondo suave (`sidebar`) y borde `line`: se distingue del fondo y de las
  // superficies en ambos temas sin competir con el primario (ADR 0027 §45). En
  // peso medio: el semibold queda para primario y peligro (§76).
  secondary: "bg-sidebar font-medium text-fg border-line hover:bg-selection",
  danger: "bg-surface font-semibold text-danger border-danger hover:bg-danger-soft",
  ghost: "bg-transparent font-medium text-fg border-transparent hover:bg-selection",
};

// 44 px en móvil (área táctil) y 40 px desde `sm` (ADR 0027 §37). Al pulsar baja
// 1 px (solo transform), para que el toque se note también en el móvil.
const BASE =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-sm border px-4 text-sm transition-colors duration-150 not-disabled:active:translate-y-px disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-10";

/** Clases de botón para otros elementos (p. ej. un `Link` con aspecto de botón). */
export function buttonClass(variant: Variant = "primary", className = ""): string {
  return `${BASE} ${VARIANTS[variant]} ${className}`;
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  /** Muestra el texto de progreso y deshabilita el botón. */
  pending?: boolean;
  pendingLabel?: string;
}

export function Button({
  variant = "primary",
  pending = false,
  pendingLabel = "Guardando…",
  type = "button",
  className = "",
  disabled,
  autoFocus,
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      autoFocus={autoFocus}
      // Marca para Dialog: el autoFocus de React se pierde si el <dialog> aún está cerrado.
      data-autofocus={autoFocus || undefined}
      disabled={disabled || pending}
      aria-busy={pending || undefined}
      className={buttonClass(variant, className)}
      {...rest}
    >
      {pending ? pendingLabel : children}
    </button>
  );
}
