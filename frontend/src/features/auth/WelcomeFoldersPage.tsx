import { useState } from "react";
import { Navigate, useNavigate } from "react-router";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { FolderPicker } from "@/features/shares/FolderPicker";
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

  if (me.role !== "admin") return <Navigate to="/" replace />;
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
              {added === null ? "Ahora no" : "Continuar"}
            </Button>
          }
        />
      </div>
    </AuthLayout>
  );
}
