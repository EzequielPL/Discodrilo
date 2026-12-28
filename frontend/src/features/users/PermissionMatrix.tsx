import { useId } from "react";
import { Badge } from "@/components/ui/Badge";
import { quotedList } from "@/features/shares/place";
import { ShareIcon } from "@/features/shares/ShareIcon";
import type { AdminShare } from "@/types/api";
import { LEVELS, levelLabel, outerAccess, type PermissionMap } from "./permissions";

interface PermissionMatrixProps {
  shares: AdminShare[];
  value: PermissionMap;
  /** Lo guardado, para señalar lo que cambia (ADR 0027 §112). */
  saved?: PermissionMap;
  onChange: (value: PermissionMap) => void;
  disabled?: boolean;
}

/**
 * Lo que hay que saber del permiso elegido (ADR 0034 §12): los permisos no se restan, así
 * que uno sobre un disco vale para todo lo de dentro, tenga la carpeta el que tenga.
 */
function permissionNote(share: AdminShare, shares: AdminShare[], value: PermissionMap) {
  const level = value[share.id] ?? "none";
  const notes: string[] = [];

  const outer = outerAccess(share, shares, value);
  if (outer) {
    notes.push(`Ya tiene acceso por ${outer.name}: ${levelLabel(value[outer.id] ?? "none")}.`);
  }

  if (level !== "none") {
    const inner = shares.filter((other) => other.contained_in.includes(share.id));
    if (inner.length > 0) {
      const names = quotedList(inner.map((other) => other.name));
      notes.push(`Incluye todo lo que hay dentro, también ${names}.`);
    } else if (share.kind === "disk") {
      notes.push("Incluye todas sus carpetas.");
    }
  }
  return notes.join(" ");
}

/** Permiso por disco o carpeta compartida: Ninguno / Ver / Editar (RF-3). */
export function PermissionMatrix({ shares, value, saved, onChange, disabled }: PermissionMatrixProps) {
  const groupName = useId();
  if (shares.length === 0) {
    return <p className="text-sm text-muted">Todavía no has añadido carpetas.</p>;
  }
  // Los discos primero, como en Inicio y en el menú.
  const disks = shares.filter((share) => share.kind === "disk");
  const folders = shares.filter((share) => share.kind !== "disk");
  return (
    <ul className="max-w-3xl divide-y divide-line overflow-clip rounded-md border border-line" aria-label="Permisos por carpeta">
      {[...disks, ...folders].map((share) => {
        const current = value[share.id] ?? "none";
        const labelId = `${groupName}-${share.id}-label`;
        const placeId = `${groupName}-${share.id}-place`;
        const noteId = `${groupName}-${share.id}-note`;
        const beforeId = `${groupName}-${share.id}-before`;
        const before = saved?.[share.id] ?? "none";
        const changed = saved !== undefined && before !== current;
        const place = share.kind === "disk" ? "Disco" : share.disk ? `En ${share.disk}` : null;
        const note = permissionNote(share, shares, value);
        return (
          <li
            key={share.id}
            data-changed={changed || undefined}
            className="relative flex flex-col gap-2 p-3 data-changed:bg-warning-soft"
          >
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <span className="flex min-w-0 items-center gap-3">
                <ShareIcon kind={share.kind} />
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-2">
                    <span id={labelId} className="min-w-0 break-words font-medium">
                      {share.name}
                    </span>
                    {!share.available && <Badge>No disponible</Badge>}
                    {share.read_only && <Badge tone="warning">Solo lectura</Badge>}
                    {changed && (
                      <span id={beforeId} className="text-xs font-medium text-warning">
                        Antes: {levelLabel(before)}
                      </span>
                    )}
                  </span>
                  {place && (
                    <span id={placeId} className="block break-words text-xs text-muted">
                      {place}
                    </span>
                  )}
                </span>
              </span>
              <div
                className="flex flex-wrap gap-1 sm:shrink-0"
                role="radiogroup"
                aria-labelledby={labelId}
                aria-describedby={
                  [changed && beforeId, place && placeId, note && noteId].filter(Boolean).join(" ") ||
                  undefined
                }
              >
                {LEVELS.map((level) => (
                  <label
                    key={level.value}
                    className="flex min-h-10 cursor-pointer items-center gap-2 rounded-sm border border-line bg-surface px-3 text-sm has-[:checked]:border-accent has-[:checked]:bg-selection has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent"
                  >
                    <input
                      type="radio"
                      name={`${groupName}-${share.id}`}
                      value={level.value}
                      checked={current === level.value}
                      disabled={disabled}
                      onChange={() => onChange({ ...value, [share.id]: level.value })}
                      // El foco se ve en toda la opción.
                      className="outline-none"
                    />
                    {level.label}
                  </label>
                ))}
              </div>
            </div>
            {/* Siempre montada, para que se anuncie al elegir; vacía, fuera del flujo. */}
            <p
              id={noteId}
              aria-live="polite"
              className="break-words text-sm text-muted empty:absolute sm:pl-8"
            >
              {note}
            </p>
          </li>
        );
      })}
    </ul>
  );
}
