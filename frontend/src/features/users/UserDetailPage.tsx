import { useMutation, useQuery } from "@tanstack/react-query";
import { ChevronLeft } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useParams } from "react-router";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { PasswordField, SelectField, TextField } from "@/components/ui/Field";
import { Loading, QueryError, errorMessage } from "@/components/ui/QueryState";
import { PageHeader, Section } from "@/components/ui/Section";
import { unsavedCount, useUnsavedChanges } from "@/components/ui/UnsavedChanges";
import { useCurrentUser } from "@/features/auth/session";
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
import { PermissionsEditor } from "./PermissionsEditor";
import { toPermissionMap, type PermissionMap } from "./permissions";
import { ROLE_LABELS, isLastAdmin, useRefreshUser, userKey, usersKey } from "./queries";

export function UserDetailPage() {
  const { id = "" } = useParams();
  const user = useQuery({ queryKey: userKey(id), queryFn: () => api.user(id) });

  return (
    <>
      <Link
        to="/admin/usuarios"
        className="mb-2 -ml-1 inline-flex min-h-11 items-center gap-1 rounded-sm pr-2 text-sm text-muted hover:text-accent md:min-h-8"
      >
        <ChevronLeft aria-hidden="true" className="size-4" />
        Usuarios
      </Link>
      {user.isPending && <Loading />}
      {user.isError &&
        (isApiError(user.error, "NOT_FOUND") ? (
          <>
            <PageHeader title="Usuario no encontrado" />
            <p className="text-sm text-muted">Puede que se haya eliminado.</p>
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
  const me = useCurrentUser();
  // Aquí y no en su editor: pasar a administrador los descarta (ADR 0027 §118).
  const [editedPermissions, setEditedPermissions] = useState<PermissionMap>({});
  const savedPermissions = toPermissionMap(user.permissions);
  const pendingPermissions = Object.entries(editedPermissions).some(
    ([id, level]) => level !== (savedPermissions[id] ?? "none"),
  );

  return (
    <>
      <PageHeader
        title={user.username}
        detail={`Creado: ${formatDate(user.created_at)}`}
        lead={
          <span
            aria-hidden="true"
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-selection text-lg font-semibold text-accent"
          >
            {user.username.charAt(0).toUpperCase()}
          </span>
        }
      />
      <div className="flex flex-col gap-6">
        <ProfileForm
          user={user}
          pendingPermissions={pendingPermissions}
          onBecomeAdmin={() => setEditedPermissions({})}
        />
        {user.role === "admin" ? (
          <AdminPermissions />
        ) : (
          <PermissionsEditor user={user} edited={editedPermissions} onEdit={setEditedPermissions} />
        )}
        {user.id === me.id ? <OwnPassword /> : <ResetPasswordForm userId={user.id} />}
      </div>
    </>
  );
}

/**
 * El usuario es el único administrador (RF-3: no se puede degradar ni borrar).
 * Con la lista de `/admin/users` (la de «Usuarios», ya en caché casi siempre);
 * mientras no llega, no se afirma nada.
 */
function useIsLastAdmin(user: Pick<UserDetail, "id" | "role">): boolean {
  const users = useQuery({ queryKey: usersKey, queryFn: api.users, enabled: user.role === "admin" });
  return users.isSuccess && isLastAdmin(user, users.data.users);
}

interface ProfileFormProps {
  user: UserDetail;
  /** Hay permisos sin guardar, que un administrador no usa. */
  pendingPermissions: boolean;
  onBecomeAdmin: () => void;
}

function ProfileForm({ user, pendingPermissions, onBecomeAdmin }: ProfileFormProps) {
  const refresh = useRefreshUser(user.id);
  const lastAdmin = useIsLastAdmin(user);
  // Solo lo editado; null = el valor guardado, que puede cambiar al recargar.
  const [editedUsername, setUsername] = useState<string | null>(null);
  const [editedRole, setRole] = useState<Role | null>(null);
  const username = editedUsername ?? user.username;
  const role = editedRole ?? user.role;
  const [usernameError, setUsernameError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const body: { username?: string; role?: Role } = {};
  if (username !== user.username) body.username = username;
  if (role !== user.role) body.role = role;
  const count = Object.keys(body).length;
  const changed = count > 0;
  useUnsavedChanges(changed ? `Los datos de «${user.username}» tienen ${unsavedCount(count)}.` : null);

  const update = useMutation({
    mutationFn: () => api.updateUser(user.id, body),
    onSuccess: (updated) => {
      if (updated.role === "admin") onBecomeAdmin();
      setSaved(true);
      setUsername(null);
      setRole(null);
      refresh(updated);
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!changed || update.isPending) return;
    setSaved(false);
    const error = validateUsername(username);
    setUsernameError(error);
    if (error) return;
    if (body.role === "admin" && pendingPermissions) setConfirming(true);
    else update.mutate();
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
            error={body.username === undefined ? null : usernameError}
          />
          <SelectField
            label="Rol"
            value={role}
            onChange={(e) => setRole(e.target.value as Role)}
            // Solo cuando aplica (ADR 0027 §61): en los demás era ruido.
            hint={
              lastAdmin
                ? "Es el único administrador. Nombra a otro antes de cambiarle el rol."
                : undefined
            }
          >
            <option value="user">{ROLE_LABELS.user}</option>
            <option value="admin">{ROLE_LABELS.admin}</option>
          </SelectField>
        </div>
        {changed && update.isError && <Alert tone="error">{errorMessage(update.error)}</Alert>}
        {saved && !changed && <Alert tone="success">Cambios guardados.</Alert>}
        <div>
          {/* Solo con algo que guardar (ADR 0027 §118), y en verde solo entonces (§121). */}
          <Button
            type="submit"
            variant={changed ? "primary" : "secondary"}
            disabled={!changed}
            pending={update.isPending}
          >
            Guardar datos
          </Button>
        </div>
      </form>
      {confirming && (
        <ConfirmDialog
          title="¿Pasar a administrador?"
          confirmLabel="Pasar a administrador"
          cancelLabel="Seguir aquí"
          onConfirm={() => {
            setConfirming(false);
            update.mutate();
          }}
          onCancel={() => setConfirming(false)}
        >
          Los permisos de «{user.username}» que no has guardado se perderán. Un administrador accede
          a todos los discos y carpetas.
        </ConfirmDialog>
      )}
    </Section>
  );
}

function AdminPermissions() {
  return (
    <Section title="Permisos">
      <p className="text-sm text-muted">
        Los administradores acceden a todas las carpetas compartidas, así que no hace falta darles
        permisos. Si cambias el rol a «Usuario», podrás asignarle permisos por carpeta.
      </p>
    </Section>
  );
}

/** La propia se cambia con la actual, sin cerrar esta sesión (ADR 0027 §146). */
function OwnPassword() {
  return (
    <Section title="Contraseña">
      <p className="text-sm">
        Cambia tu contraseña en{" "}
        <Link
          to="/cuenta"
          className="rounded-sm font-medium text-accent underline underline-offset-4 hover:text-accent-strong"
        >
          Mi cuenta
        </Link>
        .
      </p>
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
        <PasswordField
          label="Nueva contraseña"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          hint="Al menos 8 caracteres."
          error={errors.password}
        />
        <PasswordField
          label="Repite la contraseña"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          error={errors.confirm}
        />
        {reset.isError && <Alert tone="error">{errorMessage(reset.error)}</Alert>}
        {reset.isSuccess && <Alert tone="success">Contraseña restablecida.</Alert>}
        <div>
          <Button type="submit" variant="secondary" pending={reset.isPending}>
            Restablecer contraseña
          </Button>
        </div>
      </form>
    </Section>
  );
}
