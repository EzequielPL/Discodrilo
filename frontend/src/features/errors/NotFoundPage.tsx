import { MapPinOff } from "lucide-react";
import { Link } from "react-router";
import { buttonClass } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { useDocumentTitle } from "@/lib/useDocumentTitle";

/** Error 404 de la aplicación (§7), con la maquetación común de estados. */
export function NotFoundPage() {
  useDocumentTitle("Página no encontrada");
  return (
    <EmptyState
      as="h1"
      border="solid"
      icon={MapPinOff}
      title="Página no encontrada"
      description="La dirección no existe o ya no está disponible."
      actions={
        <Link to="/" className={buttonClass("primary")}>
          Ir a Inicio
        </Link>
      }
    />
  );
}
