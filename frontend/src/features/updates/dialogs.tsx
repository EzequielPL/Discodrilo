import { LoaderCircle } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { errorMessage } from "@/components/ui/QueryState";
import { api } from "@/lib/api";
import { writeClipboard } from "@/lib/clipboard";
import type { UpdateStatus } from "@/types/api";
import { useUpdateAction } from "./queries";

const SCRIPT = "discodrilo-update.sh";

/** Descarga el script tal como es en esa versión, no el de la rama principal. */
function downloadCommand(version: string): string {
  return `curl -fsSLO https://raw.githubusercontent.com/EzequielPL/Discodrilo/v${version}/scripts/${SCRIPT}`;
}

/** Órdenes para actualizar en el servidor: con el script o a mano. */
export function HowToDialog({ status, onClose }: { status: UpdateStatus; onClose: () => void }) {
  const version = status.latest?.version ?? status.current_version;
  return (
    <Dialog title={`Actualizar a Discodrilo ${version}`} onClose={onClose} size="lg">
      {status.installer.state === "pinned" && (
        <Alert tone="warning">
          Tu contenedor usa una versión fija de la imagen. Cámbiala por <code>{version}</code> o por{" "}
          <code>latest</code> donde lo configuraste y vuelve a crearlo.
        </Alert>
      )}
      <section className="flex flex-col gap-2 text-sm">
        <h3 className="font-semibold">Con el script (Linux)</h3>
        <p className="text-muted">
          Ejecútalo en el servidor. Guarda una copia de la base de datos y, si la versión nueva no
          arranca, vuelve a la anterior.
        </p>
        <Command
          label="Actualizar con el script"
          text={`${downloadCommand(version)}\nsudo sh ${SCRIPT}`}
        />
        <p className="text-muted">
          Para actualizar desde Discodrilo con un botón a partir de ahora, instálalo una vez:
        </p>
        <Command label="Instalar el script" text={`sudo sh ${SCRIPT} --install`} />
      </section>
      <section className="flex flex-col gap-2 text-sm">
        <h3 className="font-semibold">A mano, con Compose</h3>
        <Command label="Actualizar con Compose" text="docker compose pull && docker compose up -d" />
        <p className="text-muted">
          Sin Compose: descarga la imagen, borra el contenedor y créalo con la misma orden que usaste
          al instalar. Tus archivos y tus datos no están dentro del contenedor.
        </p>
      </section>
      <div className="flex justify-end">
        <Button onClick={onClose} autoFocus>
          Entendido
        </Button>
      </div>
    </Dialog>
  );
}

function Command({ label, text }: { label: string; text: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [copied, setCopied] = useState<"ok" | "failed" | null>(null);
  const statusId = useId();
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-start gap-2">
        <textarea
          ref={ref}
          readOnly
          aria-label={label}
          aria-describedby={statusId}
          value={text}
          rows={text.length > 60 ? 4 : 1}
          onFocus={(event) => event.currentTarget.select()}
          className="min-h-10 min-w-0 flex-1 resize-none rounded-sm border border-control bg-bg px-3 py-2 font-mono text-xs/5 wrap-anywhere text-fg field-sizing-content"
        />
        <Button
          variant="secondary"
          aria-label={`Copiar: ${label}`}
          onClick={() => {
            void writeClipboard(text, ref.current).then((ok) => setCopied(ok ? "ok" : "failed"));
          }}
        >
          Copiar
        </Button>
      </div>
      <p id={statusId} aria-live="polite" className="text-xs text-muted empty:hidden">
        {copied === "ok" && "Copiado."}
        {copied === "failed" && "No se pudo copiar. Selecciona el texto y cópialo a mano."}
      </p>
    </div>
  );
}

export function InstallDialog({ version, onClose }: { version: string; onClose: () => void }) {
  const install = useUpdateAction(api.installUpdate);
  return (
    <Dialog title={`¿Actualizar a Discodrilo ${version}?`} onClose={onClose}>
      <div className="flex flex-col gap-2 text-sm">
        <p>
          Discodrilo se cerrará para todos durante uno o dos minutos. Antes se guarda una copia de la
          base de datos y, si la versión nueva no arranca, se vuelve a la actual.
        </p>
        <p className="text-muted">Las subidas en curso se detienen y se pueden reanudar después.</p>
      </div>
      {install.isError && <Alert tone="error">{errorMessage(install.error)}</Alert>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" onClick={onClose} autoFocus>
          Cancelar
        </Button>
        <Button
          onClick={() => install.mutate(undefined, { onSuccess: onClose })}
          pending={install.isPending}
          pendingLabel="Pidiendo…"
        >
          Actualizar
        </Button>
      </div>
    </Dialog>
  );
}

/** A partir de aquí se dice que tarda más de lo normal. */
const SLOW = 5 * 60_000;

/** Mientras el servidor se actualiza no hay nada que hacer en la página: no se cierra. */
export function InstallingDialog({ version }: { version?: string }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), SLOW);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <Dialog title="Actualizando Discodrilo…" onClose={() => {}}>
      <div role="status" className="flex items-start gap-3 text-sm">
        <LoaderCircle
          aria-hidden="true"
          className="mt-0.5 size-5 shrink-0 animate-spin text-accent"
        />
        <div className="flex flex-col gap-2">
          <p>
            {version ? `Se está instalando la versión ${version}. ` : ""}La página se recarga sola al
            terminar.
          </p>
          {slow && (
            <p className="text-muted">
              Está tardando más de lo normal. En el servidor puedes ver qué hace con{" "}
              <code className="break-all">journalctl -u discodrilo-update</code>.
            </p>
          )}
        </div>
      </div>
    </Dialog>
  );
}
