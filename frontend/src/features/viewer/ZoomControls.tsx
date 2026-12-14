import { ZoomIn, ZoomOut } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

/**
 * Reducir, porcentaje (editable), ampliar y el botón de ajuste de cada visor
 * (PDF: «Ajustar al ancho»; imagen: «Ajustar a la ventana»), dentro de su barra
 * de controles (ADR 0027 §65–66). El porcentaje se muestra redondeado; cada
 * visor decide el paso de los botones (`stepUp`, `stepDown`) y los límites.
 */
export function ZoomControls({
  percent,
  min,
  max,
  onChange,
  stepUp,
  stepDown,
  fitLabel,
  fitIcon,
  fitted,
  onFit,
  disabled = false,
}: {
  percent: number;
  min: number;
  max: number;
  onChange: (percent: number) => void;
  stepUp: (percent: number) => number;
  stepDown: (percent: number) => number;
  fitLabel: string;
  fitIcon: ReactNode;
  fitted: boolean;
  onFit: () => void;
  disabled?: boolean;
}) {
  const clamp = (value: number) => Math.min(max, Math.max(min, value));
  return (
    <>
      <ToolButton
        label="Reducir"
        disabled={disabled || percent <= min + 1e-6}
        onClick={() => onChange(clamp(stepDown(percent)))}
      >
        <ZoomOut aria-hidden="true" className="size-4" />
      </ToolButton>
      <PercentField
        percent={percent}
        disabled={disabled}
        onChange={(value) => onChange(clamp(value))}
      />
      <ToolButton
        label="Ampliar"
        disabled={disabled || percent >= max - 1e-6}
        onClick={() => onChange(clamp(stepUp(percent)))}
      >
        <ZoomIn aria-hidden="true" className="size-4" />
      </ToolButton>
      <ToolButton label={fitLabel} pressed={fitted} disabled={disabled} onClick={onFit}>
        {fitIcon}
      </ToolButton>
    </>
  );
}

/** Siguiente múltiplo de `step` por encima de `percent` (110 → 120; 115 → 120). */
export function nextStep(percent: number, step: number): number {
  return (Math.floor(percent / step + 1e-6) + 1) * step;
}

/** Múltiplo de `step` anterior a `percent` (110 → 100; 115 → 110). */
export function previousStep(percent: number, step: number): number {
  return (Math.ceil(percent / step - 1e-6) - 1) * step;
}

/**
 * Porcentaje escrito: «125», «125 %» o «125,5». `null` si no es un número
 * positivo (el campo vuelve en silencio al zoom actual).
 */
export function parsePercent(text: string): number | null {
  const match = /^\s*(\d+(?:[.,]\d+)?)\s*%?\s*$/.exec(text);
  if (!match) return null;
  const value = Number(match[1]!.replace(",", "."));
  return value > 0 ? value : null;
}

/**
 * Campo del zoom: muestra el porcentaje actual; se escribe otro y se aplica con
 * Intro o al salir del campo, acotado a los límites del visor.
 */
function PercentField({
  percent,
  disabled,
  onChange,
}: {
  percent: number;
  disabled: boolean;
  onChange: (percent: number) => void;
}) {
  const id = useId();
  // Lo escrito y aún no confirmado; `null` muestra el zoom actual.
  const [draft, setDraft] = useState<string | null>(null);

  function commit() {
    if (draft === null) return;
    const value = parsePercent(draft);
    if (value !== null) onChange(value);
    setDraft(null);
  }

  return (
    <div className="flex items-center gap-0.5">
      <label htmlFor={id} className="sr-only">
        Zoom (%)
      </label>
      <input
        id={id}
        type="text"
        inputMode="numeric"
        enterKeyHint="done"
        autoComplete="off"
        disabled={disabled}
        value={draft ?? String(Math.round(percent))}
        onChange={(event) => setDraft(event.target.value)}
        onFocus={(event) => event.target.select()}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          commit();
          event.currentTarget.select();
        }}
        className="h-11 w-11 rounded-sm border border-control bg-surface px-0.5 text-center text-base text-fg tabular-nums disabled:opacity-40 sm:h-8 sm:w-12 sm:text-sm"
      />
      <span aria-hidden="true" className="text-xs sm:text-sm">
        %
      </span>
    </div>
  );
}

export function ToolButton({
  label,
  disabled,
  pressed,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  pressed?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className="inline-flex size-11 shrink-0 items-center justify-center rounded-sm text-fg hover:bg-selection disabled:opacity-40 aria-pressed:bg-selection aria-pressed:text-accent sm:size-10"
    >
      {children}
    </button>
  );
}

/** Clases de la barra de controles de los visores de PDF e imagen. */
export const TOOLBAR_CLASS =
  "flex flex-wrap items-center justify-center gap-0.5 border-b border-line px-1 py-1 text-sm sm:gap-1 sm:px-2";
