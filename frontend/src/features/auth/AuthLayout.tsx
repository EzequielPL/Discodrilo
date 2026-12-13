import type { ReactNode } from "react";
import { Brand } from "@/components/ui/Brand";
import { useDocumentTitle } from "@/lib/useDocumentTitle";
import { AuthIllustration } from "./AuthIllustration";

interface AuthLayoutProps {
  /** Título visible (único `h1` de la pantalla). */
  title: string;
  /** Nombre de la pestaña («<página> — Discodrilo»); por defecto, `title`. */
  pageTitle?: string;
  description?: ReactNode;
  children: ReactNode;
}

/**
 * Marco de bienvenida y login. En escritorio (lg), pantalla dividida: marca y
 * formulario a la izquierda, sin tarjeta, y a la derecha un panel decorativo
 * con la ilustración (oculto a la tecnología de apoyo). En móvil y tableta,
 * solo la marca y el formulario.
 */
export function AuthLayout({ title, pageTitle, description, children }: AuthLayoutProps) {
  useDocumentTitle(pageTitle ?? title);
  return (
    <div className="grid min-h-dvh bg-bg text-fg lg:grid-cols-[minmax(0,1fr)_minmax(0,38%)]">
      <div className="flex min-w-0 flex-col px-4 py-6 sm:px-8 lg:px-12">
        <header>
          <Brand />
        </header>
        <main className="flex flex-1 items-center justify-center py-10 sm:py-12 lg:py-4">
          <div className="w-full max-w-sm lg:max-w-md">
            <h1 className="text-3xl font-bold tracking-tight text-balance sm:text-4xl">{title}</h1>
            {description && <p className="mt-2 text-base text-muted">{description}</p>}
            <div className="mt-8 lg:mt-6">{children}</div>
          </div>
        </main>
      </div>
      <div
        aria-hidden="true"
        data-testid="panel-ilustracion"
        className="hidden items-center justify-center border-l border-line bg-selection p-10 lg:flex"
      >
        <AuthIllustration className="w-full max-w-md" />
      </div>
    </div>
  );
}
