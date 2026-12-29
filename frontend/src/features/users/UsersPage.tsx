import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ellipsis, Trash2, UserRoundPen } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useMenuButton } from "@/components/ui/menu";
import { Loading, QueryError, errorMessage } from "@/components/ui/QueryState";
import { PageHeader } from "@/components/ui/Section";
import { useUnsavedTexts } from "@/components/ui/UnsavedChanges";
import { useCurrentUser } from "@/features/auth/session";
import { useCompactLayout } from "@/features/explorer/hooks";
import { api } from "@/lib/api";
import type { UserSummary } from "@/types/api";
import { CreateUserForm } from "./CreateUserForm";
import { ROLE_LABELS, isLastAdmin, usersKey } from "./queries";
import { useUserAccess, type UserAccess } from "./useUserAccess";

export function UsersPage() {
  const users = useQuery({ queryKey: usersKey, queryFn: api.users });
  const access = useUserAccess(users.data?.users ?? []);
  const [creating, setCreating] = useState(false);
  const [closing, setClosing] = useState(false);
  const unsaved = useUnsavedTexts();
  const [created, setCreated] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<UserSummary | null>(null);
  const [deleted, setDeleted] = useState<string | null>(null);

  return (
    <>
      <PageHeader title="Usuarios">
        <Button
          aria-expanded={creating}
          aria-controls="nuevo-usuario"
          variant={creating ? "secondary" : "primary"}
          onClick={() => {
            // Con algo escrito, cerrarlo lo perdería: pregunta (ADR 0027 §147).
            if (creating && unsaved.length > 0) return setClosing(true);
            setCreating((v) => !v);
            setCreated(null);
          }}
        >
          {creating ? "Cerrar formulario" : "Nuevo usuario"}
        </Button>
      </PageHeader>

      <div className="flex flex-col gap-6">
        {/* Vacía, fuera del flujo: si no, el `gap-6` deja un hueco doble bajo el
            título. `absolute` y no `hidden`, para no sacarla del árbol de
            accesibilidad y que se siga anunciando lo que aparezca. */}
        <div aria-live="polite" className="empty:absolute">
          {created && <Alert tone="success">Usuario «{created}» creado.</Alert>}
          {deleted && <Alert tone="success">Usuario «{deleted}» eliminado.</Alert>}
        </div>

        {creating && (
          <div id="nuevo-usuario">
            <CreateUserForm
              onCreated={(username) => {
                setCreating(false);
                setDeleted(null);
                setCreated(username);
              }}
            />
          </div>
        )}

        {users.isSuccess && <UnassignedShares users={users.data.users} access={access} />}

        {users.isPending && <Loading />}
        {users.isError && <QueryError error={users.error} onRetry={() => void users.refetch()} />}
        {users.isSuccess && (
          <UsersTable
            users={users.data.users}
            access={access}
            onDelete={(user) => {
              setCreated(null);
              setDeleted(null);
              setToDelete(user);
            }}
          />
        )}
      </div>

      {closing && (
        <ConfirmDialog
          title="¿Cerrar sin guardar?"
          confirmLabel="Cerrar sin guardar"
          cancelLabel="Seguir aquí"
          onConfirm={() => {
            setClosing(false);
            setCreating(false);
          }}
          onCancel={() => setClosing(false)}
        >
          {unsaved.join(" ")} Si cierras el formulario ahora, se perderán.
        </ConfirmDialog>
      )}

      {toDelete && (
        <DeleteUserDialog
          user={toDelete}
          onCancel={() => setToDelete(null)}
          onDeleted={() => {
            setDeleted(toDelete.username);
            setToDelete(null);
          }}
        />
      )}
    </>
  );
}

/** Aviso si hay carpetas que solo ve el admin; sin otros usuarios, no tiene sentido. */
function UnassignedShares({ users, access }: { users: UserSummary[]; access: UserAccess }) {
  const { unassigned } = access;
  if (!users.some((user) => user.role !== "admin") || !unassigned?.length) return null;
  return (
    <Alert tone="info">
      Nadie más tiene acceso a: {unassigned.map((share) => share.name).join(", ")}. Asigna permisos
      desde cada usuario.
    </Alert>
  );
}

const MAX_NAMES = 5;

/**
 * Qué carpetas edita y cuáles solo ve (ADR 0027 §117). Si son muchas, o mientras no
 * se saben, cuántas: el detalle está en su ficha.
 */
function PermissionSummary({ user, access }: { user: UserSummary; access: UserAccess }) {
  if (user.role === "admin") return "Acceso total";
  const { view, edit } = user.permissions;
  if (view + edit === 0) return "Sin acceso";
  const rows = [
    { level: "edit", label: "Editar", count: edit },
    { level: "view", label: "Solo ver", count: view },
  ] as const;
  return rows
    .filter(({ count }) => count > 0)
    .map(({ level, label, count }) => {
      const names = access.names(user.id, level);
      const total = names?.length || count;
      return (
        <span key={level} className="block">
          <span className="text-muted">{label}: </span>
          {names?.length && total <= MAX_NAMES
            ? names.join(", ")
            : total === 1
              ? "1 carpeta"
              : `${total} carpetas`}
        </span>
      );
    });
}

interface UsersListProps {
  users: UserSummary[];
  access: UserAccess;
  onDelete: (user: UserSummary) => void;
}

/**
 * Lista de usuarios: tabla desde `sm`; en móvil, una lista de filas apiladas
 * (nombre, rol y permisos, y sus acciones con 44 px), para no obligar a
 * desplazarse en horizontal (ADR 0027 §57).
 */
function UsersTable(props: UsersListProps) {
  const compact = useCompactLayout();
  return compact ? <UsersCards {...props} /> : <UsersGrid {...props} />;
}

function userHref(user: UserSummary): string {
  return `/admin/usuarios/${encodeURIComponent(user.id)}`;
}

function UserLink({ user }: { user: UserSummary }) {
  const me = useCurrentUser();
  return (
    <>
      <Link
        to={userHref(user)}
        className="wrap-anywhere font-medium text-accent underline-offset-4 hover:underline"
      >
        {user.username}
      </Link>
      {user.id === me.id && <span className="ml-2 text-xs text-muted">(tú)</span>}
    </>
  );
}

const MENU_ITEM =
  "flex min-h-11 items-center gap-3 rounded-sm px-3 text-left outline-offset-[-2px] sm:min-h-9";

interface UserActionsProps {
  user: UserSummary;
  /** Es el único administrador: el servidor no deja eliminarlo (RF-3). */
  lastAdmin: boolean;
  onDelete: (user: UserSummary) => void;
}

/** Lo que se puede hacer con un usuario: eliminar no compite con entrar en su ficha. */
function UserActions({ user, lastAdmin, onDelete }: UserActionsProps) {
  const { open, close, buttonRef, menuRef, buttonProps, menuProps } = useMenuButton();
  const label = `Acciones de ${user.username}`;
  return (
    <div className="relative shrink-0">
      <button
        ref={buttonRef}
        type="button"
        {...buttonProps}
        aria-label={label}
        title="Acciones"
        className="flex size-11 items-center justify-center rounded-sm text-muted hover:bg-selection hover:text-fg aria-expanded:bg-selection sm:size-10"
      >
        <Ellipsis aria-hidden="true" className="size-5" />
      </button>
      {open && (
        <div
          ref={menuRef}
          {...menuProps}
          aria-label={label}
          className="absolute top-full right-0 z-10 mt-1 flex w-60 flex-col rounded-md border border-line bg-surface p-1 text-sm shadow-lg"
        >
          <Link
            to={userHref(user)}
            role="menuitem"
            tabIndex={-1}
            className={`${MENU_ITEM} text-fg hover:bg-selection focus-visible:bg-selection`}
          >
            <UserRoundPen aria-hidden="true" className="size-4 shrink-0 text-muted" />
            {user.role === "admin" ? "Cambiar datos" : "Cambiar datos y permisos"}
          </Link>
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            // `aria-disabled` y no `disabled`: con el teclado se llega y se lee el motivo.
            aria-disabled={lastAdmin || undefined}
            onClick={() => {
              if (lastAdmin) return;
              close();
              onDelete(user);
            }}
            className={`${MENU_ITEM} ${
              lastAdmin
                ? "py-2 text-muted focus-visible:bg-selection"
                : "text-danger hover:bg-danger-soft focus-visible:bg-danger-soft"
            }`}
          >
            <Trash2 aria-hidden="true" className="size-4 shrink-0" />
            <span>
              Eliminar usuario
              {lastAdmin && <span className="block text-xs">Es el único administrador.</span>}
            </span>
          </button>
        </div>
      )}
    </div>
  );
}

function UsersCards({ users, access, onDelete }: UsersListProps) {
  return (
    <ul
      aria-label="Usuarios"
      className="divide-y divide-line rounded-lg border border-line bg-surface"
    >
      {users.map((user) => (
        <li key={user.id} className="flex items-start gap-3 py-3 pr-2 pl-4">
          <div className="min-w-0 flex-1">
            <p className="text-base">
              <UserLink user={user} />
              <span className="text-sm text-muted"> · {ROLE_LABELS[user.role]}</span>
            </p>
            <div className="mt-1 text-sm wrap-anywhere">
              <PermissionSummary user={user} access={access} />
            </div>
          </div>
          <UserActions
            user={user}
            lastAdmin={isLastAdmin(user, users)}
            onDelete={onDelete}
          />
        </li>
      ))}
    </ul>
  );
}

function UsersGrid({ users, access, onDelete }: UsersListProps) {
  return (
    // Sin desplazamiento propio: recortaría el menú de las últimas filas. Los nombres
    // largos se parten.
    <div className="rounded-lg border border-line bg-surface">
      <table className="w-full text-left text-sm wrap-anywhere">
        <caption className="sr-only">Usuarios</caption>
        <thead className="border-b border-line text-muted">
          <tr>
            <th scope="col" className="px-4 py-3 font-medium">
              Usuario
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              Rol
            </th>
            <th scope="col" className="w-1/2 px-4 py-3 font-medium">
              Permisos
            </th>
            <th scope="col" className="w-0 px-4 py-3 font-medium">
              <span className="sr-only">Acciones</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {users.map((user) => (
            <tr key={user.id} className="h-16">
              <td className="px-4 py-2">
                <UserLink user={user} />
              </td>
              <td className="px-4 py-2 whitespace-nowrap">{ROLE_LABELS[user.role]}</td>
              <td className="px-4 py-2">
                <PermissionSummary user={user} access={access} />
              </td>
              <td className="px-4 py-2">
                <UserActions
                  user={user}
                  lastAdmin={isLastAdmin(user, users)}
                  onDelete={onDelete}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DeleteUserDialog({
  user,
  onCancel,
  onDeleted,
}: {
  user: UserSummary;
  onCancel: () => void;
  onDeleted: () => void;
}) {
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: () => api.deleteUser(user.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: usersKey });
      onDeleted();
    },
  });

  return (
    <ConfirmDialog
      title="Eliminar usuario"
      confirmLabel="Eliminar"
      pending={remove.isPending}
      error={remove.isError ? errorMessage(remove.error) : null}
      onConfirm={() => remove.mutate()}
      onCancel={onCancel}
    >
      ¿Eliminar a «{user.username}»? Se cerrarán sus sesiones y se revocarán sus tokens MCP. Sus
      archivos no se tocan.
    </ConfirmDialog>
  );
}
