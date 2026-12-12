import { Eye, Lock, Pencil } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import type { Share } from "@/types/api";

/**
 * Texto del permiso de un share (ADR 0027 §38). El montaje `ro` se indica en el
 * mismo texto: con `editar` explica por qué no se puede modificar nada.
 */
export function permissionText(share: Pick<Share, "access" | "read_only">): string {
  const level = share.access === "edit" ? "Editar" : "Ver";
  return `Permiso: ${level}${share.read_only ? " (montaje de solo lectura)" : ""}`;
}

/**
 * Insignia del permiso: «Ver» en tono neutro (ojo), «Editar» en acento (lápiz) y
 * «Editar» sobre un montaje de solo lectura en aviso (candado). Icono y texto
 * distintos, así que no depende solo del color.
 */
export function PermissionBadge({ share }: { share: Pick<Share, "access" | "read_only"> }) {
  const edit = share.access === "edit";
  const tone = !edit ? "neutral" : share.read_only ? "warning" : "accent";
  const icon = share.read_only ? Lock : edit ? Pencil : Eye;
  return (
    <Badge tone={tone} icon={icon}>
      {permissionText(share)}
    </Badge>
  );
}
