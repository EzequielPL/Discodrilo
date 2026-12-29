import { quotedList } from "@/features/shares/place";
import type { AdminShare, PermissionLevel, SharePermission } from "@/types/api";

export type PermissionMap = Record<string, PermissionLevel>;

export const LEVELS: { value: PermissionLevel; label: string }[] = [
  { value: "none", label: "Ninguno" },
  { value: "view", label: "Ver" },
  { value: "edit", label: "Editar" },
];

/** Lo que permite cada nivel: en la ficha y al crear un usuario. */
export const LEVELS_HELP =
  "Ninguno: no ve el disco o la carpeta. Ver: navegar, buscar, descargar y previsualizar. Editar: además subir, crear, renombrar, mover y eliminar.";

const RANK: Record<PermissionLevel, number> = { none: 0, view: 1, edit: 2 };

export function levelLabel(level: PermissionLevel): string {
  return LEVELS.find((item) => item.value === level)?.label ?? level;
}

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

/** La que la contiene y le da más permiso que el suyo propio, si hay alguna. */
export function outerAccess(
  share: AdminShare,
  shares: AdminShare[],
  value: PermissionMap,
): AdminShare | undefined {
  let outer: AdminShare | undefined;
  for (const candidate of shares) {
    if (!candidate.available || !share.contained_in.includes(candidate.id)) continue;
    const best = RANK[value[(outer ?? share).id] ?? "none"];
    if (RANK[value[candidate.id] ?? "none"] > best) outer = candidate;
  }
  return outer;
}

/** Carpetas cuyo permiso elegido no es el guardado. */
export function changedShares(shares: AdminShare[], saved: PermissionMap, value: PermissionMap) {
  return shares.filter((share) => (value[share.id] ?? "none") !== (saved[share.id] ?? "none"));
}

/** Lo que de verdad puede hacer: cuenta el disco que la contiene y el montaje de solo lectura. */
function effectiveLevel(share: AdminShare, shares: AdminShare[], value: PermissionMap) {
  const level = value[(outerAccess(share, shares, value) ?? share).id] ?? "none";
  return level === "edit" && share.read_only ? "view" : level;
}

const EFFECTS = ["dejará de ver", "solo podrá ver", "podrá ver", "podrá editar", "tendrá el mismo acceso a"];

/** «pablo dejará de ver «Fotos» y podrá editar «Documentos»»: lo que pasará al guardar. */
export function describeChanges(
  username: string,
  shares: AdminShare[],
  saved: PermissionMap,
  value: PermissionMap,
): string {
  const groups = new Map<string, string[]>();
  for (const share of changedShares(shares, saved, value)) {
    const before = effectiveLevel(share, shares, saved);
    const after = effectiveLevel(share, shares, value);
    let effect = "tendrá el mismo acceso a";
    if (RANK[after] < RANK[before]) effect = after === "none" ? "dejará de ver" : "solo podrá ver";
    if (RANK[after] > RANK[before]) effect = after === "view" ? "podrá ver" : "podrá editar";
    groups.set(effect, [...(groups.get(effect) ?? []), share.name]);
  }
  // Lo que se pierde, primero.
  const parts = EFFECTS.flatMap((effect) => {
    const names = groups.get(effect);
    if (!names) return [];
    return `${effect} ${names.length > 2 ? `${names.length} carpetas` : quotedList(names)}`;
  });
  return `${username} ${new Intl.ListFormat("es").format(parts)}`;
}
