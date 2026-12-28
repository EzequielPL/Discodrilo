import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useBlocker } from "react-router";
import { ConfirmDialog } from "./ConfirmDialog";

type SetChanges = (id: string, text: string | null) => void;

const SetContext = createContext<SetChanges | null>(null);
const TextsContext = createContext<string[]>([]);

/** "1 cambio sin guardar", "3 cambios sin guardar". */
export function unsavedCount(count: number): string {
  return `${count} ${count === 1 ? "cambio" : "cambios"} sin guardar`;
}

/**
 * Pregunta antes de salir de la página, o de cerrarla, con cambios sin guardar (ADR 0027
 * §112 y §118). Uno para toda la aplicación: el router solo admite un aviso a la vez, y
 * una página puede tener varios formularios.
 */
export function UnsavedChangesProvider({ children }: { children: ReactNode }) {
  const [changes, setChanges] = useState<ReadonlyMap<string, string>>(new Map());
  const set = useCallback<SetChanges>((id, text) => {
    setChanges((previous) => {
      const next = new Map(previous);
      if (text === null) next.delete(id);
      else next.set(id, text);
      return next;
    });
  }, []);
  const texts = useMemo(() => [...changes.values()], [changes]);

  return (
    <SetContext value={set}>
      <TextsContext value={texts}>
        {children}
        <Guard texts={texts} />
      </TextsContext>
    </SetContext>
  );
}

function Guard({ texts }: { texts: string[] }) {
  const when = texts.length > 0;
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      when &&
      currentLocation.pathname !== nextLocation.pathname &&
      // Sin sesión ya no hay con qué guardarlos; «Cerrar sesión» pregunta antes (§118).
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
      {texts.join(" ")} Si sales ahora, se perderán.
    </ConfirmDialog>
  );
}

/** Declara lo que se perdería al salir, en una frase; null si no hay nada sin guardar. */
export function useUnsavedChanges(text: string | null) {
  const set = useContext(SetContext);
  if (!set) throw new Error("useUnsavedChanges fuera de UnsavedChangesProvider");
  const id = useId();
  useLayoutEffect(() => {
    if (text === null) return;
    set(id, text);
    return () => set(id, null);
  }, [set, id, text]);
}

/** Lo que hay sin guardar en la página abierta: una frase por formulario. */
export function useUnsavedTexts(): string[] {
  return useContext(TextsContext);
}
