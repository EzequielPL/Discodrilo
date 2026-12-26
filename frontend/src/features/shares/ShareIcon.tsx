import { HardDrive } from "lucide-react";
import { FileIcon } from "@/components/ui/FileIcon";
import type { ShareKind } from "@/types/api";

/** Icono de lo compartido: un disco entero o una carpeta. Decorativo. */
export function ShareIcon({ kind, className = "size-5" }: { kind: ShareKind; className?: string }) {
  return kind === "disk" ? (
    <HardDrive aria-hidden="true" data-icon="disk" className={`shrink-0 text-muted ${className}`} />
  ) : (
    <FileIcon name="folder" className={className} />
  );
}
