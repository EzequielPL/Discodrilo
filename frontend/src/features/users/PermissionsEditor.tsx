import { useMutation } from "@tanstack/react-query";
import { TriangleAlert } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Loading, QueryError, errorMessage } from "@/components/ui/QueryState";
import { Section } from "@/components/ui/Section";
import { useToast } from "@/components/ui/Toast";
import { UnsavedChangesGuard } from "@/components/ui/UnsavedChangesGuard";
import { api } from "@/lib/api";
import { publishSpace } from "@/lib/publishSpace";
import type { UserDetail } from "@/types/api";
import { PermissionMatrix } from "./PermissionMatrix";
import {
  changedShares,
  describeChanges,
  toPermissionList,
  toPermissionMap,
  type PermissionMap,
} from "./permissions";
import { useAdminShares, useRefreshUser } from "./queries";

/**
 * Permisos de un usuario. Lo que cambia se señala en su fila y, mientras no se guarde,
 * una barra al pie de la ventana dice qué pasará y deja guardarlo o descartarlo
 * (ADR 0027 §112).
 */
export function PermissionsEditor({ user }: { user: UserDetail }) {
  const shares = useAdminShares();
  const list = shares.data?.shares ?? [];
  const refresh = useRefreshUser(user.id);
  const toast = useToast();
  const formId = useId();
  const form = useRef<HTMLFormElement>(null);
  const bar = useRef<HTMLElement>(null);
  const changedRow = useRef<Element | null>(null);
  const saved = toPermissionMap(user.permissions);
  // Solo lo que cambia: el resto sigue lo guardado, que puede cambiar al recargar.
  const [edited, setEdited] = useState<PermissionMap>({});
  const value = { ...saved, ...edited };
  const count = changedShares(list, saved, value).length;
  const countText = count === 1 ? "1 cambio sin guardar" : `${count} cambios sin guardar`;

  const save = useMutation({
    mutationFn: async (map: PermissionMap) => {
      const permissions = toPermissionList(list, map);
      await api.setPermissions(user.id, permissions);
      return permissions;
    },
    onSuccess: (permissions) => {
      toast.success("Permisos guardados.");
      refresh({ ...user, permissions });
      close();
    },
  });

  /** La barra flota sobre la lista: la fila que se está usando no puede quedar detrás. */
  function keepInView(row: Element | null) {
    if (!row || !bar.current) return;
    if (row.getBoundingClientRect().bottom > bar.current.getBoundingClientRect().top) {
      row.scrollIntoView({ block: "center" });
    }
  }
  useLayoutEffect(() => keepInView(changedRow.current), [edited]);

  // Los avisos salen encima de la barra: si no, taparían «Guardar permisos».
  const shown = count > 0;
  useLayoutEffect(() => {
    const element = bar.current;
    if (!shown || !element) return;
    return publishSpace("--save-bar-space", element, () => element.offsetHeight + 16);
  }, [shown]);

  /** Ya no hay cambios: la barra desaparece y el foco vuelve a la lista. */
  function close() {
    changedRow.current = null;
    setEdited({});
    form.current?.focus({ preventScroll: true });
  }

  return (
    <>
      <Section
        title="Permisos"
        description="Ninguno: no ve la carpeta. Ver: navegar, buscar, descargar y previsualizar. Editar: además subir, crear, renombrar, mover y borrar."
      >
        {shares.isPending && <Loading label="Cargando carpetas…" />}
        {shares.isError && <QueryError error={shares.error} onRetry={() => void shares.refetch()} />}
        {shares.isSuccess && (
          <form
            id={formId}
            ref={form}
            tabIndex={-1}
            aria-label="Permisos"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              if (count > 0 && !save.isPending) save.mutate(value);
            }}
            onChange={(event) => {
              changedRow.current = (event.target as Element).closest("li");
            }}
            // Con el teclado; con el ratón, mover la página al pulsar haría fallar el clic.
            onFocus={(event) => {
              if (event.target.matches(":focus-visible")) keepInView(event.target.closest("li"));
            }}
            className="outline-none"
          >
            <PermissionMatrix
              shares={list}
              value={value}
              saved={saved}
              onChange={(next) => {
                save.reset();
                setEdited(
                  Object.fromEntries(
                    Object.entries(next).filter(([id, level]) => level !== (saved[id] ?? "none")),
                  ),
                );
              }}
              disabled={save.isPending}
            />
          </form>
        )}
      </Section>

      {/* Siempre montada, para que se anuncie. */}
      <p role="status" className="sr-only">
        {count > 0 && `${countText}.`}
      </p>
      {shown && (
        // Va detrás de los permisos al recorrer la página con el teclado, pero se ve al pie
        // de la ventana (y, con la página al final, después de todo lo demás).
        <section
          ref={bar}
          aria-label="Cambios sin guardar"
          data-save-bar=""
          className="sticky bottom-[calc(max(var(--upload-panel-space,0px),var(--nav-space))+1rem)] z-10 order-last flex flex-col gap-3 rounded-lg border border-line bg-surface p-4 shadow-lg"
        >
          {save.isError && <Alert tone="error">{errorMessage(save.error)}</Alert>}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
            <TriangleAlert aria-hidden="true" className="size-5 shrink-0 text-warning" />
            <div className="min-w-0 flex-1 basis-48 text-sm">
              <p className="font-semibold">{countText}</p>
              <p className="break-words text-muted">
                {describeChanges(user.username, list, saved, value)}
              </p>
            </div>
            <div className="ml-auto flex flex-wrap justify-end gap-2">
              <Button
                variant="secondary"
                disabled={save.isPending}
                onClick={() => {
                  save.reset();
                  close();
                }}
              >
                Descartar
              </Button>
              <Button type="submit" form={formId} pending={save.isPending}>
                Guardar permisos
              </Button>
            </div>
          </div>
        </section>
      )}
      <UnsavedChangesGuard when={shown}>
        {`Los permisos de «${user.username}» tienen ${countText}. Si sales ahora, se perderán.`}
      </UnsavedChangesGuard>
    </>
  );
}
