import { Search } from "lucide-react";
import { useOpenSearch } from "./context";

/**
 * Botón con aspecto de campo que abre el buscador flotante (ADR 0027 §93) en Inicio
 * (§115). No se muestra si no hay dónde buscar.
 */
export function SearchField({ className = "" }: { className?: string }) {
  const open = useOpenSearch();
  if (!open) return null;
  return (
    <button
      type="button"
      onClick={open}
      aria-haspopup="dialog"
      aria-keyshortcuts="Control+F Meta+F"
      className={`flex min-h-11 w-full max-w-120 items-center gap-3 rounded-md border border-control bg-surface px-3 text-left text-sm text-muted transition-colors duration-150 hover:border-accent hover:text-fg ${className}`}
    >
      <Search aria-hidden="true" className="size-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate">Buscar archivos y carpetas</span>
      <kbd
        aria-hidden="true"
        className="shrink-0 rounded-sm border border-line px-1.5 py-0.5 text-xs text-muted"
      >
        Ctrl F
      </kbd>
    </button>
  );
}
