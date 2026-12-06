import { useMutation, useQuery } from "@tanstack/react-query";
import { useState, type ChangeEvent, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { TextField } from "@/components/ui/Field";
import { Loading, QueryError, errorMessage } from "@/components/ui/QueryState";
import { api } from "@/lib/api";
import {
  collectErrors,
  validateConfirmation,
  validatePassword,
  validateUsername,
  type FieldErrors,
} from "@/lib/validation";
import { AuthLayout } from "./AuthLayout";
import { useStartSession } from "./session";

type Field = "username" | "password" | "confirm";

export function WelcomePage() {
  const status = useQuery({ queryKey: ["setup-status"], queryFn: api.setupStatus });

  if (status.isPending) {
    return (
      <AuthLayout title="Bienvenida">
        <Loading />
      </AuthLayout>
    );
  }
  if (status.isError) {
    return (
      <AuthLayout title="Bienvenida">
        <QueryError error={status.error} onRetry={() => void status.refetch()} />
      </AuthLayout>
    );
  }
  // RF-1: tras el primer arranque la pantalla deja de estar disponible.
  if (!status.data.setup_required) return <Navigate to="/" replace />;
  return <WelcomeForm />;
}

function WelcomeForm() {
  const navigate = useNavigate();
  const startSession = useStartSession();
  const [values, setValues] = useState({ username: "", password: "", confirm: "" });
  const [errors, setErrors] = useState<FieldErrors<Field>>({});

  const setup = useMutation({
    mutationFn: api.setup,
    onSuccess: (me) => {
      startSession(me);
      navigate("/", { replace: true });
    },
  });

  const update = (field: Field) => (event: ChangeEvent<HTMLInputElement>) =>
    setValues((v) => ({ ...v, [field]: event.target.value }));

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const found = collectErrors<Field>({
      username: validateUsername(values.username),
      password: validatePassword(values.password),
      confirm: validateConfirmation(values.password, values.confirm),
    });
    setErrors(found ?? {});
    if (found) return;
    setup.mutate({ username: values.username, password: values.password });
  }

  return (
    <AuthLayout
      title="Bienvenida"
      description="Crea la cuenta de administrador para empezar a usar Discodrilo."
    >
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
        <TextField
          label="Usuario"
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={64}
          value={values.username}
          onChange={update("username")}
          hint="Letras sin acentos, números, punto, guion bajo o guion."
          error={errors.username}
        />
        <TextField
          label="Contraseña"
          name="password"
          type="password"
          autoComplete="new-password"
          value={values.password}
          onChange={update("password")}
          hint="Al menos 8 caracteres."
          error={errors.password}
        />
        <TextField
          label="Repite la contraseña"
          name="confirm"
          type="password"
          autoComplete="new-password"
          value={values.confirm}
          onChange={update("confirm")}
          error={errors.confirm}
        />
        {setup.isError && <Alert tone="error">{errorMessage(setup.error)}</Alert>}
        <Button
          type="submit"
          pending={setup.isPending}
          pendingLabel="Creando…"
          className="w-full"
        >
          Crear administrador
        </Button>
      </form>
    </AuthLayout>
  );
}
