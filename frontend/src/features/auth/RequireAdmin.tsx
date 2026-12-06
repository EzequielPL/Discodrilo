import { Outlet } from "react-router";
import { Alert } from "@/components/ui/Alert";
import { PageHeader } from "@/components/ui/Section";
import { useCurrentUser } from "./session";

/** Oculta la administración a quien no es admin. El servidor responde 403 igualmente. */
export function RequireAdmin() {
  const me = useCurrentUser();
  if (me.role !== "admin") {
    return (
      <>
        <PageHeader title="Sin permiso" />
        <Alert tone="error">Esta sección solo está disponible para administradores.</Alert>
      </>
    );
  }
  return <Outlet />;
}
