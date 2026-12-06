import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Loading, QueryError, errorMessage } from "@/components/ui/QueryState";
import { PageHeader } from "@/components/ui/Section";
import { useCurrentUser } from "@/features/auth/session";
import { api } from "@/lib/api";
import type { UserSummary } from "@/types/api";
import { CreateUserForm } from "./CreateUserForm";
import { ROLE_LABELS, usersKey } from "./queries";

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
        <div aria-live="polite">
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

function permissionSummary(user: UserSummary): string {
  if (user.role === "admin") return "Acceso total";
  const { view, edit } = user.permissions;
  if (view === 0 && edit === 0) return "Sin acceso";
  return `Ver: ${view} · Editar: ${edit}`;
}

function UsersTable({
  users,
  onDelete,
}: {
  users: UserSummary[];
  onDelete: (user: UserSummary) => void;
}) {
  const me = useCurrentUser();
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
                <Link
                  to={`/admin/usuarios/${encodeURIComponent(user.id)}`}
                  className="font-medium text-accent underline-offset-4 hover:underline"
                >
                  {user.username}
                </Link>
                {user.id === me.id && <span className="ml-2 text-xs text-muted">(tú)</span>}
              </td>
              <td className="px-4 py-2">{ROLE_LABELS[user.role]}</td>
              <td className="px-4 py-2 whitespace-nowrap">{permissionSummary(user)}</td>
              <td className="px-4 py-2 text-right">
                <Button
                  variant="danger"
                  onClick={() => onDelete(user)}
                  aria-label={`Borrar el usuario ${user.username}`}
                >
                  Borrar
                </Button>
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
