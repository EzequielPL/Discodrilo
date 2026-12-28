import { Eye, EyeOff } from "lucide-react";
import {
  useId,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
  type Ref,
  type SelectHTMLAttributes,
} from "react";

const CONTROL =
  "min-h-10 w-full rounded-sm border border-control bg-surface px-3 text-base text-fg aria-[invalid=true]:border-danger sm:text-sm";

interface FieldShellProps {
  id: string;
  label: string;
  hint?: ReactNode;
  error?: string | null;
  children: ReactNode;
}

function FieldShell({ id, label, hint, error, children }: FieldShellProps) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children}
      {/* El error dice lo que hay que corregir: sustituye a la ayuda (ADR 0027 §136). */}
      {hint && !error && (
        <p id={`${id}-hint`} className="text-xs text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

function describedBy(id: string, hint: unknown, error: unknown) {
  if (error) return `${id}-error`;
  return hint ? `${id}-hint` : undefined;
}

interface TextFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  ref?: Ref<HTMLInputElement>;
  label: string;
  hint?: ReactNode;
  error?: string | null;
}

export function TextField({
  label,
  hint,
  error,
  id: givenId,
  className = "",
  ...rest
}: TextFieldProps) {
  const autoId = useId();
  const id = givenId ?? autoId;
  return (
    <FieldShell id={id} label={label} hint={hint} error={error}>
      <input
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, hint, error)}
        className={`${CONTROL} ${className}`}
        {...rest}
      />
    </FieldShell>
  );
}

/**
 * Contraseña con un botón para verla o volver a ocultarla (ADR 0027 §135). Al verla es un
 * campo de texto: sin corrector, que podría enviar lo escrito fuera del equipo.
 */
export function PasswordField({
  label,
  hint,
  error,
  id: givenId,
  className = "",
  ...rest
}: Omit<TextFieldProps, "type">) {
  const autoId = useId();
  const id = givenId ?? autoId;
  const [visible, setVisible] = useState(false);
  const action = visible ? "Ocultar contraseña" : "Mostrar contraseña";
  const Icon = visible ? EyeOff : Eye;
  return (
    <FieldShell id={id} label={label} hint={hint} error={error}>
      <div className="relative">
        <input
          id={id}
          type={visible ? "text" : "password"}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(id, hint, error)}
          // Edge añade su propio botón: se oculta para no tener dos.
          className={`${CONTROL} pr-11 max-sm:min-h-11 [&::-ms-reveal]:hidden ${className}`}
          {...rest}
        />
        <button
          type="button"
          aria-label={action}
          aria-controls={id}
          title={action}
          // El foco sigue en el campo: en el móvil, el teclado no se cierra.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => setVisible(!visible)}
          className="absolute inset-y-0 right-0 flex w-11 cursor-pointer items-center justify-center rounded-sm text-muted -outline-offset-2 transition-colors duration-150 hover:text-fg"
        >
          <Icon aria-hidden="true" className="size-4.5" />
        </button>
      </div>
    </FieldShell>
  );
}

interface SelectFieldProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label: string;
  hint?: ReactNode;
  error?: string | null;
}

export function SelectField({
  label,
  hint,
  error,
  id: givenId,
  children,
  ...rest
}: SelectFieldProps) {
  const autoId = useId();
  const id = givenId ?? autoId;
  return (
    <FieldShell id={id} label={label} hint={hint} error={error}>
      <select
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, hint, error)}
        className={CONTROL}
        {...rest}
      >
        {children}
      </select>
    </FieldShell>
  );
}
