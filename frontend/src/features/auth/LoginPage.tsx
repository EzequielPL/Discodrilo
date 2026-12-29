import { useMutation } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { PasswordField, TextField } from "@/components/ui/Field";
import { errorMessage } from "@/components/ui/QueryState";
import { api, ApiError } from "@/lib/api";
import { safeNext } from "@/lib/safeNext";
import { AuthLayout } from "./AuthLayout";
import type { LoginRedirectState } from "./RequireAuth";
import { useEndSession, useStartSession } from "./session";
import { useCountdown } from "./useCountdown";

const DEFAULT_LOCK_SECONDS = 60;

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const startSession = useStartSession();
  const endSession = useEndSession();
  const expired = (location.state as LoginRedirectState | null)?.expired === true;

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [missing, setMissing] = useState(false);
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);
  const remaining = useCountdown(lockedUntil);
  const locked = remaining > 0;

  // Al llegar al login (cierre de sesión o sesión caducada) no deben quedar datos
  // ni token CSRF de la sesión anterior.
  useEffect(() => endSession(), [endSession]);

  const login = useMutation({
    mutationFn: api.login,
    onSuccess: (me) => {
      startSession(me);
      navigate(safeNext(searchParams.get("next")), { replace: true });
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === "SETUP_REQUIRED") {
        navigate("/bienvenida", { replace: true });
      } else if (error instanceof ApiError && error.code === "LOGIN_LOCKED") {
        const seconds = error.retryAfter ?? DEFAULT_LOCK_SECONDS;
        setLockedUntil(Date.now() + seconds * 1000);
      }
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (locked) return;
    if (username.trim() === "" || password === "") {
      setMissing(true);
      return;
    }
    setMissing(false);
    login.mutate({ username: username.trim(), password });
  }

  const lockError = login.error instanceof ApiError && login.error.code === "LOGIN_LOCKED";
  const showServerError = login.isError && !lockError;

  return (
    <AuthLayout
      title="Bienvenido a Discodrilo"
      pageTitle="Iniciar sesión"
      description="Entra con tu usuario y contraseña."
    >
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
        {expired && !login.isError && (
          <Alert tone="warning">Tu sesión ha caducado. Vuelve a iniciar sesión.</Alert>
        )}
        <TextField
          label="Usuario"
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          required
          className="min-h-11"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          error={missing && username.trim() === "" ? "Escribe tu nombre de usuario." : null}
        />
        <PasswordField
          label="Contraseña"
          name="password"
          autoComplete="current-password"
          required
          className="min-h-11"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={missing && password === "" ? "Escribe tu contraseña." : null}
        />
        {showServerError && <Alert tone="error">{errorMessage(login.error)}</Alert>}
        {locked && (
          <>
            {/* Se anuncia una vez; la cuenta atrás, fuera, no se relee cada segundo. */}
            <p role="alert" className="sr-only">
              {errorMessage(login.error)}
            </p>
            <p className="text-sm">
              Demasiados intentos. Podrás volver a intentarlo en{" "}
              <span className="font-semibold">{remaining} s</span>.
            </p>
          </>
        )}
        <Button
          type="submit"
          pending={login.isPending}
          pendingLabel="Entrando…"
          disabled={locked}
          className="mt-2 h-11 w-full"
        >
          Entrar
        </Button>
      </form>
    </AuthLayout>
  );
}
