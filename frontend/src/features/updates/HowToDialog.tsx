import type { ReactNode } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Command } from "@/components/ui/Command";
import { Dialog } from "@/components/ui/Dialog";

/**
 * Guía para actualizar a mano. Las órdenes van una por línea y sin `&&`, `\` ni
 * variables, para que sirvan igual en bash, PowerShell y cmd.
 */
export function HowToDialog({ version, onClose }: { version: string; onClose: () => void }) {
  return (
    <Dialog title={`Actualizar a Discodrilo ${version}`} onClose={onClose} size="lg">
      {/* El foco empieza aquí: en el botón del final, la guía se abriría por abajo. */}
      <p tabIndex={-1} data-autofocus className="text-sm outline-none">
        Ejecuta estas órdenes en una terminal del servidor. El contenedor de los ejemplos se llama{" "}
        <code>discodrilo</code>: si el tuyo tiene otro nombre, cámbialo.
      </p>
      <p className="text-sm">
        Discodrilo dejará de funcionar para todos hasta que termines. No recargues ni cierres esta
        página: no podrás volver a abrir la guía mientras tanto.
      </p>

      <section className="flex flex-col gap-2 text-sm">
        <h3 className="text-base font-semibold">1. Guarda una copia</h3>
        <Alert tone="warning">
          No te saltes este paso: sin la copia no podrás volver a la versión anterior.
        </Alert>
        <Command
          label="Guardar una copia"
          text={"docker stop discodrilo\ndocker cp discodrilo:/data discodrilo-copia"}
        />
        <p className="text-muted">
          Se guarda en la carpeta <code>discodrilo-copia</code>, donde ejecutes las órdenes; si ya
          existe, usa otro nombre. Contiene los usuarios, los permisos y los ajustes: es privada, no
          la compartas. No incluye los archivos de las carpetas compartidas.
        </p>
      </section>

      <section className="flex flex-col gap-3 text-sm">
        <h3 className="text-base font-semibold">2. Actualiza</h3>
        <p>
          Sigue solo la opción con la que instalaste Discodrilo. Si usas una versión fija en vez de{" "}
          <code>latest</code>, cambia antes su número por <code>{version}</code>.
        </p>
        <Option title="Opción A: con Compose">
          <p>En la carpeta del archivo de Compose:</p>
          <Command
            label="Actualizar con Compose"
            text={"docker compose pull\ndocker compose up -d"}
          />
        </Option>
        <Option title="Opción B: con docker run o Docker Desktop">
          <p>
            Descarga la versión nueva y cambia el nombre del contenedor actual. Si queda un{" "}
            <code>discodrilo-anterior</code> de otra vez, bórralo antes con la última orden:
          </p>
          <Command
            label="Descargar la versión nueva y cambiar el nombre del contenedor"
            text={
              "docker pull ghcr.io/ezequielpl/discodrilo:latest\ndocker rename discodrilo discodrilo-anterior"
            }
          />
          <p>
            Crea el contenedor con la misma orden <code>docker run</code> que usaste al instalar y el
            mismo volumen de <code>/data</code>. Si no la tienes, consulta los puertos, las carpetas
            y las variables del anterior:
          </p>
          <Command
            label="Consultar el contenedor anterior"
            text="docker inspect discodrilo-anterior"
          />
          <p>Cuando compruebes que todo funciona, elimina el contenedor anterior:</p>
          <Command label="Eliminar el contenedor anterior" text="docker rm discodrilo-anterior" />
        </Option>
      </section>

      <div className="flex justify-end">
        <Button onClick={onClose}>Entendido</Button>
      </div>
    </Dialog>
  );
}

function Option({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 rounded-sm border border-line p-3">
      <h4 className="font-semibold">{title}</h4>
      {children}
    </div>
  );
}
