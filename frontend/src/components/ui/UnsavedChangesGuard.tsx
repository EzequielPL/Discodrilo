import { useEffect } from "react";
import { useBlocker } from "react-router";
import { ConfirmDialog } from "./ConfirmDialog";

interface UnsavedChangesGuardProps {
  /** Hay cambios sin guardar. */
  when: boolean;
  /** Qué se pierde al salir. */
  children: string;
}

/** Pregunta antes de salir de la página, o de cerrarla, con cambios sin guardar (ADR 0027 §112). */
export function UnsavedChangesGuard({ when, children }: UnsavedChangesGuardProps) {
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      when &&
      currentLocation.pathname !== nextLocation.pathname &&
      // Al cerrar sesión ya no hay con qué guardarlos.
      nextLocation.pathname !== "/login",
  );

  useEffect(() => {
    if (!when) return;
    // Al cerrar o recargar, el navegador pregunta con su propio texto.
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [when]);

  if (blocker.state !== "blocked") return null;
  return (
    <ConfirmDialog
      title="¿Salir sin guardar?"
      confirmLabel="Salir sin guardar"
      cancelLabel="Seguir aquí"
      onConfirm={() => blocker.proceed()}
      onCancel={() => blocker.reset()}
    >
      {children}
    </ConfirmDialog>
  );
}
