import { useId } from "react";
import { Badge } from "@/components/ui/Badge";
import { quotedList } from "@/features/shares/place";
import { ShareIcon } from "@/features/shares/ShareIcon";
import type { AdminShare, PermissionLevel, SharePermission } from "@/types/api";

export type PermissionMap = Record<string, PermissionLevel>;

const LEVELS: { value: PermissionLevel; label: string }[] = [
  { value: "none", label: "Ninguno" },
  { value: "view", label: "Ver" },
  { value: "edit", label: "Editar" },
];

export function toPermissionMap(permissions: SharePermission[]): PermissionMap {
  return Object.fromEntries(permissions.map((p) => [p.share_id, p.level]));
}

/**
 * Matriz completa para enviar al servidor: todas las carpetas conocidas (por defecto
 * "none") más las entradas de carpetas que ya no aparecen, para no perderlas.
 */
export function toPermissionList(shares: AdminShare[], map: PermissionMap): SharePermission[] {
  const ids = new Set([...shares.map((s) => s.id), ...Object.keys(map)]);
  return [...ids].map((share_id) => ({ share_id, level: map[share_id] ?? "none" }));
}

interface PermissionMatrixProps {
  shares: AdminShare[];
  value: PermissionMap;
  onChange: (value: PermissionMap) => void;
  disabled?: boolean;
}

const RANK: Record<PermissionLevel, number> = { none: 0, view: 1, edit: 2 };

/**
 * Lo que hay que saber del permiso elegido (ADR 0034 §12): los permisos no se restan, así
 * que uno sobre un disco vale para todo lo de dentro, tenga la carpeta el que tenga.
 */
function permissionNote(share: AdminShare, shares: AdminShare[], value: PermissionMap) {
  const level = value[share.id] ?? "none";
  const notes: string[] = [];

  let outer: AdminShare | undefined;
  for (const candidate of shares) {
    if (!candidate.available || !share.contained_in.includes(candidate.id)) continue;
    const best = RANK[(outer && value[outer.id]) ?? level];
    if (RANK[value[candidate.id] ?? "none"] > best) outer = candidate;
  }
  if (outer) {
    const label = LEVELS.find((item) => item.value === value[outer.id])?.label;
    notes.push(`Ya tiene acceso por ${outer.name}: ${label}.`);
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
export function PermissionMatrix({ shares, value, onChange, disabled }: PermissionMatrixProps) {
  const groupName = useId();
  if (shares.length === 0) {
    return <p className="text-sm text-muted">Todavía no has añadido carpetas.</p>;
  }
  // Los discos primero, como en Inicio y en el menú.
  const disks = shares.filter((share) => share.kind === "disk");
  const folders = shares.filter((share) => share.kind !== "disk");
  return (
    <ul className="max-w-3xl divide-y divide-line rounded-md border border-line" aria-label="Permisos por carpeta">
      {[...disks, ...folders].map((share) => {
        const current = value[share.id] ?? "none";
        const labelId = `${groupName}-${share.id}-label`;
        const placeId = `${groupName}-${share.id}-place`;
        const noteId = `${groupName}-${share.id}-note`;
        const place = share.kind === "disk" ? "Disco" : share.disk ? `En ${share.disk}` : null;
        const note = permissionNote(share, shares, value);
        return (
          <li key={share.id} className="relative flex flex-col gap-2 p-3">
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
                aria-describedby={[place && placeId, note && noteId].filter(Boolean).join(" ") || undefined}
              >
                {LEVELS.map((level) => (
                  <label
                    key={level.value}
                    className="flex min-h-10 cursor-pointer items-center gap-2 rounded-sm border border-line px-3 text-sm has-[:checked]:border-accent has-[:checked]:bg-selection has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent"
                  >
                    <input
                      type="radio"
                      name={`${groupName}-${share.id}`}
                      value={level.value}
                      checked={current === level.value}
                      disabled={disabled}
                      onChange={() => onChange({ ...value, [share.id]: level.value })}
                      className="accent-accent"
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
