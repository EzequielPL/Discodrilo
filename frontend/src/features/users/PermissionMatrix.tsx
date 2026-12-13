import { useId } from "react";
import { Badge } from "@/components/ui/Badge";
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

/** Permiso por carpeta compartida: Ninguno / Ver / Editar (RF-3). */
export function PermissionMatrix({ shares, value, onChange, disabled }: PermissionMatrixProps) {
  const groupName = useId();
  if (shares.length === 0) {
    return <p className="text-sm text-muted">No hay carpetas compartidas detectadas.</p>;
  }
  return (
    <ul className="max-w-3xl divide-y divide-line rounded-md border border-line" aria-label="Permisos por carpeta">
      {shares.map((share) => {
        const current = value[share.id] ?? "none";
        const labelId = `${groupName}-${share.id}-label`;
        return (
          <li key={share.id}>
            <div className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
              <span className="flex flex-wrap items-center gap-2">
                <span id={labelId} className="break-words font-medium">
                  {share.name}
                </span>
                {!share.available && <Badge>No montada</Badge>}
                {share.read_only && <Badge tone="warning">Solo lectura</Badge>}
              </span>
              <div className="flex gap-1" role="radiogroup" aria-labelledby={labelId}>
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
          </li>
        );
      })}
    </ul>
  );
}
