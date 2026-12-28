import { TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { useDocumentTitle } from "@/lib/useDocumentTitle";

/** Fallo de la propia aplicación: en lugar de la página de error del router, en inglés. */
export function CrashPage() {
  useDocumentTitle("Algo ha fallado");
  return (
    <main className="min-h-dvh bg-bg p-4 text-fg">
      <EmptyState
        as="h1"
        border="solid"
        icon={TriangleAlert}
        title="Algo ha fallado"
        description="La página no se puede mostrar. Tus archivos no se han visto afectados."
        actions={<Button onClick={() => window.location.reload()}>Recargar</Button>}
      />
    </main>
  );
}
