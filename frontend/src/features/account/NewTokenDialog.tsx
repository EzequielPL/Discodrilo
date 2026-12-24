import { useId, useRef, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { writeClipboard } from "@/lib/clipboard";
import type { CreatedMcpToken } from "@/types/api";

type CopyState = "idle" | "copied" | "failed";

/** Muestra el secreto de un token recién creado. No se puede volver a consultar. */
export function NewTokenDialog({
  token,
  onClose,
}: {
  token: CreatedMcpToken;
  onClose: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const [copy, setCopy] = useState<CopyState>("idle");

  async function copySecret() {
    const ok = await writeClipboard(token.token, inputRef.current);
    setCopy(ok ? "copied" : "failed");
  }

  return (
    <Dialog title={`Token «${token.name}» creado`} onClose={onClose}>
      <Alert tone="warning">
        Copia el token ahora: no se volverá a mostrar. Si lo pierdes, revócalo y crea otro.
      </Alert>
      <div className="flex flex-col gap-1">
        <label htmlFor={inputId} className="text-sm font-medium">
          Token
        </label>
        <input
          ref={inputRef}
          id={inputId}
          readOnly
          value={token.token}
          onFocus={(e) => e.currentTarget.select()}
          className="min-h-10 w-full rounded-sm border border-control bg-bg px-3 font-mono text-sm text-fg"
        />
      </div>
      <div aria-live="polite" className="text-sm">
        {copy === "copied" && <span>Token copiado al portapapeles.</span>}
        {copy === "failed" && (
          <span>No se pudo copiar automáticamente. Selecciona el texto y cópialo a mano.</span>
        )}
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" onClick={() => void copySecret()}>
          Copiar
        </Button>
        <Button onClick={onClose}>Ya lo he copiado</Button>
      </div>
    </Dialog>
  );
}
