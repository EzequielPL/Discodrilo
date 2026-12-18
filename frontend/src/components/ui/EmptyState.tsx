import type { LucideIcon } from "lucide-react";
import type { ReactNode, Ref } from "react";

type Tone = "neutral" | "error";

const ICON_TONES: Record<Tone, string> = {
  neutral: "bg-selection text-accent",
  error: "bg-danger-soft text-danger",
};

interface EmptyStateProps {
  icon: LucideIcon;
  title: ReactNode;
  description?: ReactNode;
  /** Botones o enlaces; el primero debería ser la acción principal. */
  actions?: ReactNode;
  /** Nivel del título: `h2` dentro de una página, `h1` si es la página entera, `h3` bajo otro `h2` (el visor). */
  as?: "h1" | "h2" | "h3";
  /** Para llevar el foco al título (recibe `tabIndex={-1}`). */
  headingRef?: Ref<HTMLHeadingElement>;
  /** `alert` en los errores; `status` si debe anunciarse al aparecer. */
  role?: "alert" | "status";
  tone?: Tone;
  /** Borde discontinuo para estados vacíos; continuo para errores. */
  border?: "dashed" | "solid";
  className?: string;
}

/**
 * Estado vacío o de error común (carpeta vacía, sin resultados, papelera vacía,
 * 404, servidor inalcanzable…): icono en un círculo, título, texto y acciones,
 * centrados. El icono es decorativo. En móvil, más compacto.
 */
export function EmptyState({
  icon: Icon,
  title,
  description,
  actions,
  as: Heading = "h2",
  headingRef,
  role,
  tone = "neutral",
  border = "dashed",
  className = "",
}: EmptyStateProps) {
  return (
    <div
      role={role}
      className={`flex flex-col items-center rounded-lg border bg-surface px-4 py-8 text-center sm:px-8 sm:py-12 ${
        border === "dashed" ? "border-dashed border-line" : "border-line"
      } ${className}`}
    >
      <span
        aria-hidden="true"
        className={`mb-4 flex size-12 items-center justify-center rounded-full sm:size-16 ${ICON_TONES[tone]}`}
      >
        <Icon className="size-6 sm:size-8" strokeWidth={1.75} />
      </span>
      <Heading
        ref={headingRef}
        tabIndex={headingRef ? -1 : undefined}
        className={`max-w-prose break-words font-semibold ${
          Heading === "h1" ? "text-2xl" : "text-lg"
        }`}
      >
        {title}
      </Heading>
      {description && (
        <div className="mt-1 max-w-prose break-words text-sm text-muted">
          {description}
        </div>
      )}
      {actions && (
        // En móvil, acciones a ancho completo y con área táctil de 44 px.
        <div className="mt-5 flex w-full flex-col items-stretch gap-2 *:min-h-11 sm:w-auto sm:flex-row sm:flex-wrap sm:justify-center sm:*:min-h-10">
          {actions}
        </div>
      )}
    </div>
  );
}

/** Variante de error: borde continuo, icono de tono error y `role="alert"`. */
export function ErrorState(props: Omit<EmptyStateProps, "role" | "border">) {
  return <EmptyState tone="error" {...props} role="alert" border="solid" />;
}
