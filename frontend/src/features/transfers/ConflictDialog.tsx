import { useId, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import type { Candidate } from "./plan";

export type ConflictChoice = "replace" | "rename" | "skip";

interface ConflictDialogProps {
  conflicts: Candidate[];
  /** Nombre del share, para nombrar la carpeta raíz. */
  shareName: string;
  /** Decisión por archivo, en el mismo orden que `conflicts`. */
  onDone: (choices: ConflictChoice[]) => void;
  onCancel: () => void;
}

function split(path: string): { name: string; folder: string } {
  const parts = path.split("/").filter(Boolean);
  return { name: parts.at(-1) ?? path, folder: parts.slice(0, -1).join("/") };
}

/** Ejemplo del nombre libre que calculará el servidor: `archivo (1).ext`. */
export function renamedExample(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return `${name} (1)`;
  return `${name.slice(0, dot)} (1)${name.slice(dot)}`;
}

/**
 * Diálogo de conflicto (§7): un archivo cada vez con Reemplazar / Renombrar /
 * Omitir y «Aplicar a todos» para los que quedan. Reemplazar advierte de que el
 * anterior se pierde sin pasar por la papelera (ADR 0008). Escape cancela la subida.
 */
export function ConflictDialog({ conflicts, shareName, onDone, onCancel }: ConflictDialogProps) {
  const [choices, setChoices] = useState<ConflictChoice[]>([]);
  const [applyAll, setApplyAll] = useState(false);
  const checkboxId = useId();
  const index = choices.length;
  const current = conflicts[index];
  if (!current) return null;
  const remaining = conflicts.length - index;
  const { name, folder } = split(current.path);

  function choose(choice: ConflictChoice) {
    const next = applyAll
      ? [...choices, ...Array<ConflictChoice>(remaining).fill(choice)]
      : [...choices, choice];
    if (next.length >= conflicts.length) onDone(next);
    else setChoices(next);
  }

  return (
    <Dialog title={`Ya existe «${name}»`} onClose={onCancel}>
      {conflicts.length > 1 && (
        <p className="text-sm text-muted" aria-live="polite">
          Conflicto {index + 1} de {conflicts.length}
        </p>
      )}
      <p className="break-words text-sm">
        En «{folder || shareName}» ya hay un archivo con este nombre. ¿Qué quieres hacer?
      </p>
      <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-muted">
        <li>
          <strong className="text-fg">Reemplazar</strong>: sustituye el archivo existente.
        </li>
        <li className="break-words">
          <strong className="text-fg">Renombrar</strong>: guarda la subida con un nombre libre,
          como «{renamedExample(name)}».
        </li>
        <li>
          <strong className="text-fg">Omitir</strong>: no sube este archivo.
        </li>
      </ul>
      <Alert tone="warning">
        Al reemplazar, el archivo anterior se pierde: no se guarda en la papelera.
      </Alert>
      {remaining > 1 && (
        <div className="flex items-center gap-2 text-sm">
          <input
            id={checkboxId}
            type="checkbox"
            checked={applyAll}
            onChange={(event) => setApplyAll(event.target.checked)}
            className="size-4 accent-accent"
          />
          <label htmlFor={checkboxId}>Aplicar a todos ({remaining} conflictos)</label>
        </div>
      )}
      {/* La clave reinicia el foco en «Renombrar» al pasar al siguiente conflicto. */}
      <div key={index} className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          Cancelar subida
        </Button>
        <Button variant="secondary" onClick={() => choose("skip")}>
          Omitir
        </Button>
        <Button variant="secondary" onClick={() => choose("rename")} autoFocus>
          Renombrar
        </Button>
        <Button variant="danger" onClick={() => choose("replace")}>
          Reemplazar
        </Button>
      </div>
    </Dialog>
  );
}
