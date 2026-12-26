import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Loading, QueryError, errorMessage } from "@/components/ui/QueryState";
import { PageHeader } from "@/components/ui/Section";
import { useCurrentUser } from "@/features/auth/session";
import { useCompactLayout } from "@/features/explorer/hooks";
import { api } from "@/lib/api";
import type { AdminShare, UserDetail, UserSummary } from "@/types/api";
import { CreateUserForm } from "./CreateUserForm";
import { ROLE_LABELS, useAdminShares, userKey, usersKey } from "./queries";

export function UsersPage() {
  const users = useQuery({ queryKey: usersKey, queryFn: api.users });
  const [creating, setCreating] = useState(false);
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
          {deleted && <Alert tone="success">Usuario «{deleted}» borrado.</Alert>}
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

        {users.isSuccess && <UnassignedShares users={users.data.users} />}

        {users.isPending && <Loading />}
        {users.isError && <QueryError error={users.error} onRetry={() => void users.refetch()} />}
        {users.isSuccess && (
          <UsersTable
            users={users.data.users}
            onDelete={(user) => {
              setCreated(null);
              setDeleted(null);
              setToDelete(user);
            }}
          />
        )}
      </div>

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

/**
 * Shares presentes a los que ningún usuario que no es admin tiene acceso
 * (ADR 0027 §52). El resumen de `/admin/users` solo trae cuántos shares ve y
 * edita cada uno (contando los ausentes), así que se pide el detalle de los que
 * tienen alguno; los que no tienen ninguno no aportan nada y no se piden.
 * Quien ve lo que la contiene también entra en ella (ADR 0034 §12).
 * Devuelve null mientras falte algún dato (o si alguno falla): no se avisa a
 * medias.
 */
export function useUnassignedShares(users: UserSummary[]): AdminShare[] | null {
  const shares = useAdminShares();
  const withAccess = users.filter(
    (user) => user.role !== "admin" && user.permissions.view + user.permissions.edit > 0,
  );
  const details = useQueries({
    queries: withAccess.map((user) => ({
      queryKey: userKey(user.id),
      queryFn: () => api.user(user.id),
    })),
  });
  if (!shares.isSuccess || details.some((detail) => !detail.isSuccess)) return null;
  const covered = new Set(
    details.flatMap((detail) =>
      (detail.data as UserDetail).permissions
        .filter((permission) => permission.level !== "none")
        .map((permission) => permission.share_id),
    ),
  );
  return shares.data.shares.filter(
    (share) => share.available && ![share.id, ...share.contained_in].some((id) => covered.has(id)),
  );
}

/** Aviso si hay carpetas que solo ve el admin; sin otros usuarios, no tiene sentido. */
function UnassignedShares({ users }: { users: UserSummary[] }) {
  const unassigned = useUnassignedShares(users);
  if (!users.some((user) => user.role !== "admin") || !unassigned?.length) return null;
  return (
    <Alert tone="info">
      Nadie más tiene acceso a: {unassigned.map((share) => share.name).join(", ")}. Asigna permisos
      desde cada usuario.
    </Alert>
  );
}

function permissionSummary(user: UserSummary): string {
  if (user.role === "admin") return "Acceso total";
  const { view, edit } = user.permissions;
  if (view === 0 && edit === 0) return "Sin acceso";
  return `Ver: ${view} · Editar: ${edit}`;
}

interface UsersListProps {
  users: UserSummary[];
  onDelete: (user: UserSummary) => void;
}

/**
 * Lista de usuarios: tabla desde `sm`; en móvil, una lista de filas apiladas
 * (nombre, rol y permisos, y «Borrar» siempre visible con 44 px), para no
 * obligar a desplazarse en horizontal (ADR 0027 §57).
 */
function UsersTable({ users, onDelete }: UsersListProps) {
  const compact = useCompactLayout();
  return compact ? (
    <UsersCards users={users} onDelete={onDelete} />
  ) : (
    <UsersGrid users={users} onDelete={onDelete} />
  );
}

function UserLink({ user }: { user: UserSummary }) {
  const me = useCurrentUser();
  return (
    <>
      <Link
        to={`/admin/usuarios/${encodeURIComponent(user.id)}`}
        className="break-words font-medium text-accent underline-offset-4 hover:underline"
      >
        {user.username}
      </Link>
      {user.id === me.id && <span className="ml-2 text-xs text-muted">(tú)</span>}
    </>
  );
}

function DeleteUserButton({ user, onDelete }: { user: UserSummary; onDelete: (user: UserSummary) => void }) {
  return (
    <Button
      variant="danger"
      onClick={() => onDelete(user)}
      aria-label={`Borrar el usuario ${user.username}`}
      className="shrink-0"
    >
      Borrar
    </Button>
  );
}

function UsersCards({ users, onDelete }: UsersListProps) {
  return (
    <ul
      aria-label="Usuarios"
      className="divide-y divide-line rounded-lg border border-line bg-surface"
    >
      {users.map((user) => (
        <li key={user.id} className="flex items-center gap-3 px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="text-base">
              <UserLink user={user} />
            </p>
            <p className="mt-0.5 text-sm text-muted">
              {ROLE_LABELS[user.role]} · {permissionSummary(user)}
            </p>
          </div>
          <DeleteUserButton user={user} onDelete={onDelete} />
        </li>
      ))}
    </ul>
  );
}

function UsersGrid({ users, onDelete }: UsersListProps) {
  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-surface">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Usuarios</caption>
        <thead className="border-b border-line text-muted">
          <tr>
            <th scope="col" className="px-4 py-3 font-medium">
              Usuario
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              Rol
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              Permisos
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              <span className="sr-only">Acciones</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {users.map((user) => (
            <tr key={user.id} className="h-row">
              <td className="px-4 py-2">
                <UserLink user={user} />
              </td>
              <td className="px-4 py-2">{ROLE_LABELS[user.role]}</td>
              <td className="px-4 py-2 whitespace-nowrap">{permissionSummary(user)}</td>
              <td className="px-4 py-2 text-right">
                <DeleteUserButton user={user} onDelete={onDelete} />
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
      title="Borrar usuario"
      confirmLabel="Borrar"
      pending={remove.isPending}
      error={remove.isError ? errorMessage(remove.error) : null}
      onConfirm={() => remove.mutate()}
      onCancel={onCancel}
    >
      ¿Borrar a «{user.username}»? Se cerrarán sus sesiones y se revocarán sus tokens MCP. Sus
      archivos no se tocan.
    </ConfirmDialog>
  );
}
