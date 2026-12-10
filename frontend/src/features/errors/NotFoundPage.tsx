import { Link } from "react-router";
import { useDocumentTitle } from "@/lib/useDocumentTitle";

export function NotFoundPage() {
  useDocumentTitle("Página no encontrada");
  return (
    <div className="flex flex-col items-start gap-3 py-6">
      <h1 className="text-2xl font-bold">Página no encontrada</h1>
      <p className="text-sm text-muted">La dirección no existe o ya no está disponible.</p>
      <Link to="/" className="text-sm font-medium text-accent underline underline-offset-4">
        Volver al inicio
      </Link>
    </div>
  );
}
