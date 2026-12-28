import { useState } from "react";
import { Navigate, useNavigate } from "react-router";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { FolderPicker } from "@/features/shares/FolderPicker";
import { useDisks } from "@/features/shares/queries";
import { AuthLayout } from "./AuthLayout";
import { useCurrentUser } from "./session";

/**
 * Segundo paso del primer arranque (RF-13): elegir qué se comparte. Se puede saltar y
 * añadir varias carpetas seguidas; después se cambia en Ajustes.
 */
export function WelcomeFoldersPage() {
  const me = useCurrentUser();
  const navigate = useNavigate();
  const [added, setAdded] = useState<string | null>(null);
  const admin = me.role === "admin";
  const disks = useDisks({ enabled: admin });
  // Cuenta también lo añadido antes de recargar o de volver a esta página.
  const some =
    added !== null || disks.data?.disks.some(({ shared, folders }) => shared || folders > 0);

  if (!admin) return <Navigate to="/" replace />;
  return (
    <AuthLayout
      title="Elige tus carpetas"
      description="Añade un disco entero o una de sus carpetas. Podrás cambiarlo en «Ajustes»."
    >
      <div className="flex flex-col gap-4">
        {added !== null && (
          <Alert tone="success">Se añadió «{added}». Da acceso desde «Usuarios».</Alert>
        )}
        <FolderPicker
          onAdded={(share) => setAdded(share.name)}
          secondary={
            <Button variant="secondary" onClick={() => navigate("/", { replace: true })}>
              {some ? "Continuar" : "Ahora no"}
            </Button>
          }
        />
      </div>
    </AuthLayout>
  );
}
