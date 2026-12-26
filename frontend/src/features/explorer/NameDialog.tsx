import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { TextField } from "@/components/ui/Field";
import { errorMessage } from "@/components/ui/QueryState";
import { api, ApiError } from "@/lib/api";
import { validateEntryName } from "@/lib/validation";
import type { Entry } from "@/types/api";

type NameDialogProps = {
  shareId: string;
  onClose: () => void;
  onDone: (entry: Entry) => void;
} & (
  | {
      mode: "create";
      /** Carpeta donde se crea. */
      parent: string;
      /** Su nombre, si no es la que se está viendo: el título lo dice (ADR 0027 §94). */
      parentName?: string;
      entry?: undefined;
    }
  | { mode: "rename"; entry: Entry; parent?: undefined }
);

/** Errores del servidor que corresponden al campo de nombre. */
function fieldError(error: unknown, name: string): string | null {
  if (!(error instanceof ApiError)) return null;
  // Un 409 también avisa de que la carpeta se comparte por separado: eso no es del nombre.
  if (error.code === "CONFLICT" && error.message.startsWith("Ya existe")) {
    return `Ya existe un elemento llamado «${name}» en esta carpeta.`;
  }
  if (error.status === 400 && error.code === "INVALID_INPUT") return error.message;
  return null;
}

/** Final de la parte del nombre sin extensión ("foto.tar.gz" → "foto.tar"). */
function stemEnd(entry: Entry): number {
  if (entry.kind === "dir") return entry.name.length;
  const dot = entry.name.lastIndexOf(".");
  return dot > 0 ? dot : entry.name.length;
}

/**
 * «Nueva carpeta» y «Renombrar» (§7): misma validación que el servidor (ADR 0025)
 * como adelanto; los errores del servidor (409, 400…) se muestran igualmente.
 */
export function NameDialog(props: NameDialogProps) {
  const { shareId, mode, entry, onClose, onDone } = props;
  const [name, setName] = useState(entry?.name ?? "");
  const [clientError, setClientError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const mutation = useMutation({
    mutationFn: (value: string) =>
      mode === "create"
        ? api.createFolder(shareId, props.parent, value)
        : api.rename(shareId, entry.path, value),
    onSuccess: onDone,
  });

  // Al abrir: foco en el campo y, al renombrar un archivo, el nombre sin extensión seleccionado.
  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    if (entry) input.setSelectionRange(0, stemEnd(entry));
    // Solo al montar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (mutation.isPending) return;
    const error = validateEntryName(name);
    setClientError(error);
    if (error) {
      inputRef.current?.focus();
      return;
    }
    if (mode === "rename" && name === entry.name) {
      onClose();
      return;
    }
    setSubmitted(name);
    mutation.mutate(name);
  }

  const serverField = mutation.isError ? fieldError(mutation.error, submitted) : null;
  const serverOther = mutation.isError && !serverField ? errorMessage(mutation.error) : null;
  // El nombre actual ya está en el campo: el título no lo repite (ADR 0027 §41).
  const createTitle =
    mode === "create" && props.parentName
      ? `Nueva carpeta en «${props.parentName}»`
      : "Nueva carpeta";
  const title = mode === "create" ? createTitle : "Renombrar";

  return (
    <Dialog title={title} onClose={onClose}>
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
        <TextField
          ref={inputRef}
          label={mode === "create" ? "Nombre de la carpeta" : "Nuevo nombre"}
          value={name}
          autoComplete="off"
          spellCheck={false}
          error={clientError ?? serverField}
          onChange={(event) => {
            setName(event.target.value);
            setClientError(null);
            if (mutation.isError) mutation.reset();
          }}
        />
        {serverOther && <Alert tone="error">{serverOther}</Alert>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            type="submit"
            pending={mutation.isPending}
            pendingLabel={mode === "create" ? "Creando…" : "Renombrando…"}
          >
            {mode === "create" ? "Crear" : "Renombrar"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
