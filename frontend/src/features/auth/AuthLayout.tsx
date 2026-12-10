import type { ReactNode } from "react";
import { Brand } from "@/components/ui/Brand";
import { useDocumentTitle } from "@/lib/useDocumentTitle";

/** Marco centrado de bienvenida y login. */
export function AuthLayout({
  title,
  description,
  children,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
}) {
  useDocumentTitle(title);
  return (
    <main className="grid min-h-dvh place-items-center bg-bg px-4 py-8 text-fg">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex justify-center">
          <Brand />
        </div>
        <div className="rounded-lg border border-line bg-surface p-5 sm:p-6">
          <h1 className="text-xl font-bold">{title}</h1>
          {description && <p className="mt-1 text-sm text-muted">{description}</p>}
          <div className="mt-5">{children}</div>
        </div>
      </div>
    </main>
  );
}
