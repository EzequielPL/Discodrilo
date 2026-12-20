import { Eye, Lock, Pencil } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import type { Share } from "@/types/api";

/**
 * Texto completo del permiso de un share (ADR 0027 §38). El montaje `ro` se
 * indica en el mismo texto: con `editar` explica por qué no se puede modificar nada.
 */
export function permissionText(share: Pick<Share, "access" | "read_only">): string {
  const level = share.access === "edit" ? "Editar" : "Ver";
  return `Permiso: ${level}${share.read_only ? " (montaje de solo lectura)" : ""}`;
}

/**
 * Texto visible de la insignia, sin el prefijo «Permiso:» (ADR 0027 §77): «Edición»,
 * «Solo ver» o, con montaje `ro`, «Solo lectura». No es un verbo, para que no se
 * lea como un botón.
 */
export function permissionLabel(share: Pick<Share, "access" | "read_only">): string {
  if (share.read_only) return "Solo lectura";
  return share.access === "edit" ? "Edición" : "Solo ver";
}

/**
 * Insignia del permiso: «Solo ver» en tono neutro (ojo), «Edición» en acento
 * (lápiz) y «Solo lectura» con candado, en aviso si el permiso es `editar` (no se
 * puede ejercer). Icono y texto distintos, así que no depende solo del color. El
 * texto completo queda en `title` y para lectores de pantalla.
 */
export function PermissionBadge({ share }: { share: Pick<Share, "access" | "read_only"> }) {
  const edit = share.access === "edit";
  const tone = !edit ? "neutral" : share.read_only ? "warning" : "accent";
  const icon = share.read_only ? Lock : edit ? Pencil : Eye;
  const full = permissionText(share);
  return (
    <Badge tone={tone} icon={icon} title={full}>
      <span aria-hidden="true">{permissionLabel(share)}</span>
      <span className="sr-only">{full}</span>
    </Badge>
  );
}
