import { useMutation } from "@tanstack/react-query";
import { TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { TextField } from "@/components/ui/Field";
import { errorMessage } from "@/components/ui/QueryState";
import { api, ApiError, isNameTaken } from "@/lib/api";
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
  if (isNameTaken(error)) {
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

/** Extensión de un archivo, o null si lo que sigue al punto no lo parece («Informe 1.5»). */
function extensionOf(name: string): string | null {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return null;
  const extension = name.slice(dot + 1);
  return /^(?!\d+$)[\p{L}\p{N}]{1,10}$/u.test(extension) ? extension : null;
}

/** Extensión que pierde el archivo con el nombre nuevo (ADR 0027 §128); null si la conserva. */
function lostExtension(entry: Entry, name: string): string | null {
  if (entry.kind === "dir" || validateEntryName(name) !== null) return null;
  const extension = extensionOf(entry.name);
  if (extension === null) return null;
  return extensionOf(name)?.toLowerCase() === extension.toLowerCase() ? null : extension;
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
  const lost = mode === "rename" ? lostExtension(entry, name) : null;

  return (
    <Dialog title={title} onClose={onClose}>
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
        <div>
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
          {/* Avisa sin impedirlo. Siempre presente, para que se anuncie al aparecer. */}
          <div role="status">
            {lost && (
              <p className="mt-2 flex items-start gap-2 text-sm">
                <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
                <span className="min-w-0">
                  El nombre ya no acaba en «.{lost}». El archivo no cambia por dentro, pero puede
                  que no se abra bien.
                </span>
              </p>
            )}
          </div>
        </div>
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
