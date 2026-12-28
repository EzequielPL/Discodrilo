import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { TextField } from "@/components/ui/Field";
import { Loading, QueryError, errorMessage } from "@/components/ui/QueryState";
import { Section } from "@/components/ui/Section";
import { api } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { validateTokenName } from "@/lib/validation";
import type { CreatedMcpToken, McpToken } from "@/types/api";
import { NewTokenDialog } from "./NewTokenDialog";

const tokensKey = ["me", "tokens"] as const;

export function TokensSection() {
  const tokens = useQuery({ queryKey: tokensKey, queryFn: api.tokens });
  const [toRevoke, setToRevoke] = useState<McpToken | null>(null);

  return (
    <Section
      title="Tokens MCP"
      description="Permiten a un cliente MCP actuar con tus permisos. El secreto solo se muestra una vez, al crearlo."
    >
      <div className="flex flex-col gap-5">
        <CreateTokenForm />
        {tokens.isPending && <Loading />}
        {tokens.isError && (
          <QueryError error={tokens.error} onRetry={() => void tokens.refetch()} />
        )}
        {tokens.isSuccess &&
          (tokens.data.tokens.length === 0 ? (
            <p className="text-sm text-muted">Todavía no has creado ningún token.</p>
          ) : (
            <TokenList tokens={tokens.data.tokens} onRevoke={setToRevoke} />
          ))}
      </div>
      {toRevoke && <RevokeDialog token={toRevoke} onDone={() => setToRevoke(null)} />}
    </Section>
  );
}

function CreateTokenForm() {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  // El secreto vive solo en este estado; al cerrar el diálogo se descarta.
  const [created, setCreated] = useState<CreatedMcpToken | null>(null);

  const create = useMutation({
    mutationFn: api.createToken,
    onSuccess: (token) => {
      setCreated(token);
      setName("");
      void queryClient.invalidateQueries({ queryKey: tokensKey });
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const error = validateTokenName(name);
    setNameError(error);
    if (!error) create.mutate(name.trim());
  }

  function closeSecret() {
    setCreated(null);
    create.reset();
  }

  return (
    <>
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <div className="sm:w-72">
          <TextField
            label="Nombre del nuevo token"
            placeholder="Por ejemplo: portátil"
            maxLength={64}
            value={name}
            onChange={(e) => setName(e.target.value)}
            error={nameError}
          />
        </div>
        <Button
          type="submit"
          variant="secondary"
          pending={create.isPending}
          pendingLabel="Creando…"
          className="sm:mt-6"
        >
          Crear token
        </Button>
      </form>
      {create.isError && <Alert tone="error">{errorMessage(create.error)}</Alert>}
      {created && <NewTokenDialog token={created} onClose={closeSecret} />}
    </>
  );
}

function TokenList({
  tokens,
  onRevoke,
}: {
  tokens: McpToken[];
  onRevoke: (token: McpToken) => void;
}) {
  return (
    <ul className="divide-y divide-line rounded-md border border-line" aria-label="Tokens MCP">
      {tokens.map((token) => (
        <li key={token.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
          <div className="min-w-0">
            <p className="break-words font-medium">{token.name}</p>
            <p className="text-xs text-muted">
              Creado: {formatDate(token.created_at)} · Último uso:{" "}
              {token.last_used_at ? formatDate(token.last_used_at) : "Nunca"}
            </p>
          </div>
          <Button
            variant="danger"
            onClick={() => onRevoke(token)}
            aria-label={`Revocar el token ${token.name}`}
          >
            Revocar
          </Button>
        </li>
      ))}
    </ul>
  );
}

function RevokeDialog({ token, onDone }: { token: McpToken; onDone: () => void }) {
  const queryClient = useQueryClient();
  const revoke = useMutation({
    mutationFn: () => api.revokeToken(token.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: tokensKey });
      onDone();
    },
  });

  return (
    <ConfirmDialog
      title="Revocar token"
      confirmLabel="Revocar"
      pending={revoke.isPending}
      error={revoke.isError ? errorMessage(revoke.error) : null}
      onConfirm={() => revoke.mutate()}
      onCancel={onDone}
    >
      ¿Revocar el token «{token.name}»? Los clientes MCP que lo usen dejarán de tener acceso. No
      se puede deshacer.
    </ConfirmDialog>
  );
}
