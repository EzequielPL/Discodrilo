import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, useParams } from "react-router";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { SelectField, TextField } from "@/components/ui/Field";
import { Loading, QueryError, errorMessage } from "@/components/ui/QueryState";
import { PageHeader, Section } from "@/components/ui/Section";
import { meKey, useCurrentUser } from "@/features/auth/session";
import { api, isApiError } from "@/lib/api";
import { formatDate } from "@/lib/format";
import {
  collectErrors,
  validateConfirmation,
  validatePassword,
  validateUsername,
  type FieldErrors,
} from "@/lib/validation";
import type { Role, UserDetail } from "@/types/api";
import {
  PermissionMatrix,
  toPermissionList,
  toPermissionMap,
  type PermissionMap,
} from "./PermissionMatrix";
import { ROLE_LABELS, useAdminShares, userKey, usersKey } from "./queries";

export function UserDetailPage() {
  const { id = "" } = useParams();
  const user = useQuery({ queryKey: userKey(id), queryFn: () => api.user(id) });

  return (
    <>
      <p className="mb-2 text-sm">
        <Link to="/admin/usuarios" className="text-accent underline-offset-4 hover:underline">
          ← Usuarios
        </Link>
      </p>
      {user.isPending && <Loading />}
      {user.isError &&
        (isApiError(user.error, "NOT_FOUND") ? (
          <>
            <PageHeader title="Usuario no encontrado" />
            <p className="text-sm text-muted">Puede que se haya borrado.</p>
          </>
        ) : (
          <QueryError error={user.error} onRetry={() => void user.refetch()} />
        ))}
      {/* key: otro usuario, otros formularios. Al recargar el mismo no se vuelven a
          montar: lo que no se ha tocado sigue los datos guardados. */}
      {user.isSuccess && <UserDetail key={user.data.id} user={user.data} />}
    </>
  );
}

function UserDetail({ user }: { user: UserDetail }) {
  return (
    <>
      <PageHeader title={user.username}>
        <p className="text-sm text-muted">Creado: {formatDate(user.created_at)}</p>
      </PageHeader>
      <div className="flex flex-col gap-6">
        <ProfileForm user={user} />
        <PermissionsSection user={user} />
        <ResetPasswordForm userId={user.id} />
      </div>
    </>
  );
}

/** Tras cambiar un usuario: refresca su ficha, la lista y, si es uno mismo, la sesión. */
function useRefreshUser(userId: string) {
  const queryClient = useQueryClient();
  const me = useCurrentUser();
  return (updated: UserDetail) => {
    queryClient.setQueryData(userKey(userId), updated);
    void queryClient.invalidateQueries({ queryKey: usersKey, exact: true });
    if (userId === me.id) void queryClient.invalidateQueries({ queryKey: meKey, exact: true });
  };
}

/**
 * El usuario es el único administrador (RF-3: no se puede degradar ni borrar).
 * Con la lista de `/admin/users` (la de «Usuarios», ya en caché casi siempre);
 * mientras no llega, no se afirma nada.
 */
function useIsLastAdmin(user: Pick<UserDetail, "id" | "role">): boolean {
  const users = useQuery({ queryKey: usersKey, queryFn: api.users, enabled: user.role === "admin" });
  if (user.role !== "admin" || !users.isSuccess) return false;
  const admins = users.data.users.filter((item) => item.role === "admin");
  return admins.length === 1 && admins[0]?.id === user.id;
}

function ProfileForm({ user }: { user: UserDetail }) {
  const refresh = useRefreshUser(user.id);
  const lastAdmin = useIsLastAdmin(user);
  // Solo lo editado; null = el valor guardado, que puede cambiar al recargar.
  const [editedUsername, setUsername] = useState<string | null>(null);
  const [editedRole, setRole] = useState<Role | null>(null);
  const username = editedUsername ?? user.username;
  const role = editedRole ?? user.role;
  const [usernameError, setUsernameError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const update = useMutation({
    mutationFn: (body: { username?: string; role?: Role }) => api.updateUser(user.id, body),
    onSuccess: (updated) => {
      setSaved(true);
      setUsername(null);
      setRole(null);
      refresh(updated);
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    setSaved(false);
    const error = validateUsername(username);
    setUsernameError(error);
    if (error) return;
    const body: { username?: string; role?: Role } = {};
    if (username !== user.username) body.username = username;
    if (role !== user.role) body.role = role;
    if (Object.keys(body).length === 0) {
      setSaved(true);
      return;
    }
    update.mutate(body);
  }

  return (
    <Section title="Datos">
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
        <div className="grid max-w-2xl gap-4 sm:grid-cols-2">
          <TextField
            label="Usuario"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={64}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            error={usernameError}
          />
          <SelectField
            label="Rol"
            value={role}
            onChange={(e) => setRole(e.target.value as Role)}
            // Solo cuando aplica (ADR 0027 §61): en los demás era ruido.
            hint={lastAdmin ? "No se puede degradar al último administrador." : undefined}
          >
            <option value="user">{ROLE_LABELS.user}</option>
            <option value="admin">{ROLE_LABELS.admin}</option>
          </SelectField>
        </div>
        {update.isError && <Alert tone="error">{errorMessage(update.error)}</Alert>}
        {saved && !update.isPending && <Alert tone="success">Cambios guardados.</Alert>}
        <div>
          <Button type="submit" pending={update.isPending}>
            Guardar datos
          </Button>
        </div>
      </form>
    </Section>
  );
}

function PermissionsSection({ user }: { user: UserDetail }) {
  if (user.role === "admin") {
    return (
      <Section title="Permisos">
        <p className="text-sm text-muted">
          Los administradores acceden a todas las carpetas compartidas, así que la matriz de
          permisos no se aplica. Si cambias el rol a «Usuario», podrás asignarle permisos por
          carpeta.
        </p>
      </Section>
    );
  }
  return <PermissionsEditor user={user} />;
}

function PermissionsEditor({ user }: { user: UserDetail }) {
  const shares = useAdminShares();
  const refresh = useRefreshUser(user.id);
  // null = lo guardado, mientras no se edite.
  const [edited, setEdited] = useState<PermissionMap | null>(null);
  const value = edited ?? toPermissionMap(user.permissions);
  const [saved, setSaved] = useState(false);

  const save = useMutation({
    mutationFn: async (map: PermissionMap) => {
      const permissions = toPermissionList(shares.data?.shares ?? [], map);
      await api.setPermissions(user.id, permissions);
      return permissions;
    },
    onSuccess: (permissions) => {
      setSaved(true);
      setEdited(null);
      refresh({ ...user, permissions });
    },
  });

  return (
    <Section
      title="Permisos"
      description="Ninguno: no ve la carpeta. Ver: navegar, buscar, descargar y previsualizar. Editar: además subir, crear, renombrar, mover y borrar."
    >
      {shares.isPending && <Loading label="Cargando carpetas…" />}
      {shares.isError && <QueryError error={shares.error} onRetry={() => void shares.refetch()} />}
      {shares.isSuccess && (
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            setSaved(false);
            save.mutate(value);
          }}
          className="flex flex-col gap-4"
        >
          <PermissionMatrix
            shares={shares.data.shares}
            value={value}
            onChange={(next) => {
              setSaved(false);
              setEdited(next);
            }}
            disabled={save.isPending}
          />
          {save.isError && <Alert tone="error">{errorMessage(save.error)}</Alert>}
          {saved && <Alert tone="success">Permisos guardados.</Alert>}
          <div>
            <Button type="submit" pending={save.isPending} disabled={shares.data.shares.length === 0}>
              Guardar permisos
            </Button>
          </div>
        </form>
      )}
    </Section>
  );
}

type PasswordField = "password" | "confirm";

function ResetPasswordForm({ userId }: { userId: string }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<FieldErrors<PasswordField>>({});

  const reset = useMutation({
    mutationFn: (value: string) => api.resetPassword(userId, value),
    onSuccess: () => {
      setPassword("");
      setConfirm("");
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const found = collectErrors<PasswordField>({
      password: validatePassword(password),
      confirm: validateConfirmation(password, confirm),
    });
    setErrors(found ?? {});
    if (!found) reset.mutate(password);
  }

  return (
    <Section
      title="Restablecer contraseña"
      description="Asigna una contraseña nueva. Se cerrarán las sesiones abiertas de este usuario."
    >
      <form noValidate onSubmit={onSubmit} className="flex max-w-sm flex-col gap-4">
        <TextField
          label="Nueva contraseña"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          hint="Al menos 8 caracteres."
          error={errors.password}
        />
        <TextField
          label="Repite la contraseña"
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          error={errors.confirm}
        />
        {reset.isError && <Alert tone="error">{errorMessage(reset.error)}</Alert>}
        {reset.isSuccess && <Alert tone="success">Contraseña restablecida.</Alert>}
        <div>
          <Button type="submit" pending={reset.isPending}>
            Restablecer contraseña
          </Button>
        </div>
      </form>
    </Section>
  );
}
