import { useMutation } from "@tanstack/react-query";
import { useState, type ChangeEvent, type FormEvent } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { TextField } from "@/components/ui/Field";
import { errorMessage } from "@/components/ui/QueryState";
import { Section } from "@/components/ui/Section";
import { api } from "@/lib/api";
import {
  collectErrors,
  validateConfirmation,
  validatePassword,
  type FieldErrors,
} from "@/lib/validation";

type Field = "current" | "next" | "confirm";
const EMPTY = { current: "", next: "", confirm: "" };

export function ChangePasswordForm() {
  const [values, setValues] = useState(EMPTY);
  const [errors, setErrors] = useState<FieldErrors<Field>>({});

  const change = useMutation({
    mutationFn: api.changePassword,
    onSuccess: () => setValues(EMPTY),
  });

  const update = (field: Field) => (event: ChangeEvent<HTMLInputElement>) =>
    setValues((v) => ({ ...v, [field]: event.target.value }));

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const found = collectErrors<Field>({
      current: values.current === "" ? "Escribe tu contraseña actual." : null,
      next: validatePassword(values.next),
      confirm: validateConfirmation(values.next, values.confirm),
    });
    setErrors(found ?? {});
    if (found) return;
    change.mutate({ current_password: values.current, new_password: values.next });
  }

  return (
    <Section
      title="Cambiar contraseña"
      description="Al cambiarla se cierran tus otras sesiones abiertas. Los tokens MCP siguen activos."
    >
      <form noValidate onSubmit={onSubmit} className="flex max-w-sm flex-col gap-4">
        <TextField
          label="Contraseña actual"
          type="password"
          autoComplete="current-password"
          value={values.current}
          onChange={update("current")}
          error={errors.current}
        />
        <TextField
          label="Nueva contraseña"
          type="password"
          autoComplete="new-password"
          value={values.next}
          onChange={update("next")}
          hint="Al menos 8 caracteres."
          error={errors.next}
        />
        <TextField
          label="Repite la nueva contraseña"
          type="password"
          autoComplete="new-password"
          value={values.confirm}
          onChange={update("confirm")}
          error={errors.confirm}
        />
        {change.isError && <Alert tone="error">{errorMessage(change.error)}</Alert>}
        {change.isSuccess && (
          <Alert tone="success">Contraseña cambiada. Se han cerrado tus otras sesiones.</Alert>
        )}
        <div>
          <Button type="submit" pending={change.isPending}>
            Cambiar contraseña
          </Button>
        </div>
      </form>
    </Section>
  );
}
