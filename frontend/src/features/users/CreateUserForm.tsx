import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { PasswordField, SelectField, TextField } from "@/components/ui/Field";
import { Loading, QueryError, errorMessage } from "@/components/ui/QueryState";
import { Section } from "@/components/ui/Section";
import { useUnsavedChanges } from "@/components/ui/UnsavedChanges";
import { api } from "@/lib/api";
import {
  collectErrors,
  validateConfirmation,
  validatePassword,
  validateUsername,
  type FieldErrors,
} from "@/lib/validation";
import type { Role } from "@/types/api";
import { PermissionMatrix } from "./PermissionMatrix";
import { LEVELS_HELP, toPermissionList, type PermissionMap } from "./permissions";
import { ROLE_LABELS, useAdminShares, usersKey } from "./queries";

type Field = "username" | "password" | "confirm";

export function CreateUserForm({ onCreated }: { onCreated: (username: string) => void }) {
  const queryClient = useQueryClient();
  const shares = useAdminShares();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [role, setRole] = useState<Role>("user");
  const [permissions, setPermissions] = useState<PermissionMap>({});
  const [errors, setErrors] = useState<FieldErrors<Field>>({});

  const touched =
    username !== "" ||
    password !== "" ||
    confirm !== "" ||
    role !== "user" ||
    Object.values(permissions).some((level) => level !== "none");
  useUnsavedChanges(touched ? "Los datos del usuario nuevo están sin guardar." : null);

  const create = useMutation({
    mutationFn: api.createUser,
    onSuccess: (user) => {
      void queryClient.invalidateQueries({ queryKey: usersKey });
      onCreated(user.username);
    },
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const found = collectErrors<Field>({
      username: validateUsername(username),
      password: validatePassword(password),
      confirm: validateConfirmation(password, confirm),
    });
    // El botón está bajo los permisos: el foco va al primer error, que puede no verse
    // (ADR 0027 §139).
    const form = event.currentTarget;
    flushSync(() => setErrors(found ?? {}));
    if (found) {
      form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      return;
    }
    create.mutate({
      username,
      password,
      role,
      permissions: role === "admin" ? [] : toPermissionList(shares.data?.shares ?? [], permissions),
    });
  }

  return (
    <Section title="Nuevo usuario">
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
            hint="Letras sin acentos, números, punto, guion bajo o guion."
            error={errors.username}
          />
          <SelectField
            label="Rol"
            value={role}
            onChange={(e) => setRole(e.target.value as Role)}
          >
            <option value="user">{ROLE_LABELS.user}</option>
            <option value="admin">{ROLE_LABELS.admin}</option>
          </SelectField>
          <PasswordField
            label="Contraseña"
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
        </div>

        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">Permisos</h3>
          {role === "admin" ? (
            <p className="text-sm text-muted">
              Los administradores acceden a todas las carpetas compartidas, así que no hace falta
              darles permisos.
            </p>
          ) : (
            <>
              <p className="max-w-prose text-sm text-muted">{LEVELS_HELP}</p>
              {shares.isPending && <Loading label="Cargando carpetas…" />}
              {shares.isError && (
                <QueryError error={shares.error} onRetry={() => void shares.refetch()} />
              )}
              {shares.isSuccess && (
                <PermissionMatrix
                  shares={shares.data.shares}
                  value={permissions}
                  onChange={setPermissions}
                />
              )}
            </>
          )}
        </div>

        {create.isError && <Alert tone="error">{errorMessage(create.error)}</Alert>}
        <div>
          <Button
            type="submit"
            pending={create.isPending}
            pendingLabel="Creando…"
            disabled={role === "user" && !shares.isSuccess}
          >
            Crear usuario
          </Button>
        </div>
      </form>
    </Section>
  );
}
