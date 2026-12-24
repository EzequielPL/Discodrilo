import { Search } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useOpenSearch } from "./context";

/** Lupa que abre el buscador flotante (ADR 0027 §93). No se muestra si no hay dónde buscar. */
export function SearchButton({ className = "" }: { className?: string }) {
  const open = useOpenSearch();
  if (!open) return null;
  return (
    <Button
      variant="ghost"
      onClick={open}
      aria-label="Buscar"
      aria-haspopup="dialog"
      aria-keyshortcuts="Control+F Meta+F"
      title="Buscar (Ctrl+F)"
      className={`size-11 shrink-0 rounded-full! px-0! sm:size-10 ${className}`}
    >
      <Search aria-hidden="true" className="size-5" />
    </Button>
  );
}
