import { Ban, Copy, RefreshCw, type LucideIcon } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { formatBytes, formatDatePair, formatDay } from "@/lib/format";
import type { Conflict } from "./plan";

export type ConflictChoice = "replace" | "rename" | "skip";

interface ConflictDialogProps {
  conflicts: Conflict[];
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

/** Tamaño y fecha de los dos archivos, que es lo que hace falta para elegir. */
function Comparison({ conflict, place }: { conflict: Conflict; place: string }) {
  const { file, existing } = conflict;
  if (!existing) {
    return <p className="text-sm wrap-anywhere">En «{place}» ya hay un archivo con este nombre.</p>;
  }
  const uploaded = new Date(file.lastModified);
  const [there, mine] = existing.modified
    ? formatDatePair(new Date(existing.modified), uploaded)
    : [null, formatDay(uploaded.toISOString())];
  const box = "min-w-0 rounded-md border border-line bg-bg px-3 py-2";
  const label = "text-xs text-muted wrap-anywhere";
  return (
    <dl className="grid grid-cols-2 gap-2 text-sm">
      <div className={box}>
        <dt className={label}>Ya está en «{place}»</dt>
        <dd>{[formatBytes(existing.size), there].filter(Boolean).join(" · ")}</dd>
      </div>
      <div className={box}>
        <dt className={label}>El que subes</dt>
        <dd>
          {formatBytes(file.size)} · {mine}
        </dd>
      </div>
    </dl>
  );
}

const TONES = {
  main: "border-accent bg-selection text-accent hover:border-accent-strong",
  plain: "border-line text-fg hover:bg-selection",
  danger: "border-line text-danger hover:border-danger hover:bg-danger-soft",
};

interface OptionProps {
  icon: LucideIcon;
  label: string;
  /** Qué pasará si se elige. */
  effect: string;
  tone: keyof typeof TONES;
  autoFocus?: boolean;
  onClick: () => void;
}

/** Una salida del conflicto: el botón entero, con lo que pasará debajo del nombre. */
function Option({ icon: Icon, label, effect, tone, autoFocus, onClick }: OptionProps) {
  return (
    <button
      type="button"
      autoFocus={autoFocus}
      data-autofocus={autoFocus || undefined}
      // El segundo clic de un doble clic caería en el conflicto siguiente, sin haberlo visto.
      onClick={(event) => event.detail <= 1 && onClick()}
      className={`flex items-center gap-4 rounded-md border px-4 py-3 text-left transition-colors duration-150 ${TONES[tone]}`}
    >
      <Icon aria-hidden="true" className="size-5 shrink-0" />
      <span className="min-w-0">
        <span className="block font-semibold">{label}</span>{" "}
        <span className="block text-sm text-muted wrap-anywhere">{effect}</span>
      </span>
    </button>
  );
}

/**
 * Diálogo de conflicto (§7, ADR 0027 §116): un archivo cada vez, con los dos comparados
 * y tres salidas que dicen lo que pasará, y «Aplicar a todos» para los que quedan. La
 * primera y con el foco es la que no pierde nada: reemplazar no pasa por la papelera
 * (ADR 0008). Escape cancela la subida.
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
      <Comparison conflict={current} place={folder || shareName} />
      {remaining > 1 && (
        <label htmlFor={checkboxId} className="flex min-h-11 items-center gap-2 text-sm sm:min-h-0">
          <input
            id={checkboxId}
            type="checkbox"
            checked={applyAll}
            onChange={(event) => setApplyAll(event.target.checked)}
            className="size-4 accent-accent"
          />
          Aplicar a todos ({remaining} conflictos)
        </label>
      )}
      {/* La clave devuelve el foco a la primera opción al pasar al siguiente conflicto. */}
      <div key={index} className="flex flex-col gap-2">
        <Option
          icon={Copy}
          label="Guardar los dos"
          effect={`El nuevo se llamará «${renamedExample(name)}».`}
          tone="main"
          autoFocus
          onClick={() => choose("rename")}
        />
        <Option
          icon={Ban}
          label="No subirlo"
          effect="Se queda el que ya está."
          tone="plain"
          onClick={() => choose("skip")}
        />
        <Option
          icon={RefreshCw}
          label="Reemplazar el que está"
          effect="Se pierde para siempre: no pasa por la papelera."
          tone="danger"
          onClick={() => choose("replace")}
        />
      </div>
      <Button variant="ghost" className="self-end" onClick={onCancel}>
        Cancelar subida
      </Button>
    </Dialog>
  );
}
