import { Lock } from "lucide-react";
import { Link, Outlet } from "react-router";
import { buttonClass } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { useDocumentTitle } from "@/lib/useDocumentTitle";
import { useCurrentUser } from "./session";

/** Oculta la administración a quien no es admin. El servidor responde 403 igualmente. */
export function RequireAdmin() {
  const me = useCurrentUser();
  return me.role === "admin" ? <Outlet /> : <AdminOnly />;
}

/** Con la maquetación común de estados y, como en ellos, una salida (ADR 0027 §149). */
function AdminOnly() {
  useDocumentTitle("Sin permiso");
  return (
    <EmptyState
      as="h1"
      border="solid"
      tone="error"
      icon={Lock}
      title="Sin permiso"
      description="Esta sección solo está disponible para administradores."
      actions={
        <Link to="/" className={buttonClass("primary")}>
          Ir a Inicio
        </Link>
      }
    />
  );
}
