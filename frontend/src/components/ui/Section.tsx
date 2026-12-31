import { useId, type ReactNode } from "react";
import { useDocumentTitle } from "@/lib/useDocumentTitle";

interface SectionProps {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}

/** Bloque con título dentro de una página (tarjeta de superficie). */
export function Section({ title, description, actions, children }: SectionProps) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="rounded-sm border border-line bg-surface p-4 sm:p-5">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        {/* Con descripción larga, las acciones siguen a la derecha mientras quepan. */}
        <div className={description ? "min-w-0 flex-1 basis-64" : undefined}>
          <h2 id={id} className="text-base font-semibold">
            {title}
          </h2>
          {description && <p className="mt-1 max-w-prose text-sm text-muted">{description}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

interface PageHeaderProps {
  title: string;
  /** Delante del título (la inicial de un usuario). */
  lead?: ReactNode;
  /** Debajo del título, en pequeño. */
  detail?: ReactNode;
  children?: ReactNode;
}

/** Cabecera de página: su título es también el de la pestaña. */
export function PageHeader({ title, lead, detail, children }: PageHeaderProps) {
  useDocumentTitle(title);
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        {lead}
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold wrap-anywhere">{title}</h1>
          {detail && <p className="text-sm text-muted">{detail}</p>}
        </div>
      </div>
      {children}
    </div>
  );
}
