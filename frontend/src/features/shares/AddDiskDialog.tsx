import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { Command } from "@/components/ui/Command";
import { Dialog } from "@/components/ui/Dialog";
import { TextField } from "@/components/ui/Field";
import { Switch } from "@/components/ui/Switch";
import {
  composeEntry,
  dockerRunLine,
  hostPath,
  nameError,
  pathError,
  suggestedName,
  type Mount,
} from "./mountCommand";

interface AddDiskDialogProps {
  /** Nombres de los montajes que ya hay: dos no pueden llamarse igual. */
  mounted: string[];
  onClose: () => void;
}

/**
 * Guía «Cómo conectar otro disco»: Discodrilo no puede montarlo, así que prepara la línea que
 * falta y dice qué hacer con ella. No envía nada al servidor.
 */
export function AddDiskDialog({ mounted, onClose }: AddDiskDialogProps) {
  // `null`: sin tocar. La ruta vacía no empieza con un error y el nombre sigue a la ruta.
  const [typedPath, setTypedPath] = useState<string | null>(null);
  const [typedName, setTypedName] = useState<string | null>(null);
  const [readOnly, setReadOnly] = useState(false);

  const path = typedPath ?? "";
  const name = typedName ?? suggestedName(path);
  const source = hostPath(path);
  const wrongName = nameError(name, mounted);
  const mount = source && !wrongName ? { source, name: name.trim(), readOnly } : null;

  return (
    <Dialog title="Cómo conectar otro disco" onClose={onClose} size="lg">
      <p className="text-sm">
        Discodrilo solo ve los discos y las carpetas que montas en su contenedor. Escribe cuál
        quieres y copia la línea que tienes que añadir.
      </p>
      <TextField
        data-autofocus
        label="Ruta en el servidor"
        hint="Por ejemplo, D:\ en Windows o /mnt/datos en Linux. No sale de tu navegador."
        // Con una sola letra aún se está escribiendo «D:».
        error={typedPath === null || path.trim().length === 1 ? null : pathError(path)}
        value={path}
        onChange={(event) => setTypedPath(event.target.value)}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
      />
      <TextField
        label="Nombre"
        hint="Así se llamará en Discodrilo."
        error={typedName === null && !source ? null : wrongName}
        value={name}
        onChange={(event) => setTypedName(event.target.value)}
        autoComplete="off"
        spellCheck={false}
      />
      <Switch
        label="Solo lectura"
        hint="Nadie podrá subir, cambiar ni eliminar sus archivos desde Discodrilo."
        checked={readOnly}
        onChange={setReadOnly}
      />

      {mount ? (
        <Steps mount={mount} />
      ) : (
        <p className="text-sm text-muted">
          Cuando completes la ruta y el nombre, aquí verás los pasos.
        </p>
      )}

      <div className="flex justify-end">
        <Button variant={mount ? "primary" : "secondary"} onClick={onClose}>
          Cerrar
        </Button>
      </div>
    </Dialog>
  );
}

function Steps({ mount }: { mount: Mount }) {
  const entry = composeEntry(mount);
  const line = dockerRunLine(mount);
  return (
    <>
      <section className="flex flex-col gap-3 text-sm">
        <h3 className="text-base font-semibold">1. Vuelve a crear el contenedor</h3>
        <p>
          Sigue solo la opción con la que instalaste Discodrilo. No se pierde nada: tus archivos
          siguen en sus discos, y los usuarios, los permisos y los ajustes, en el volumen de{" "}
          <code>/data</code>.
        </p>
        <p>
          Discodrilo dejará de funcionar para todos hasta que termines. No recargues ni cierres esta
          página: no podrás volver a abrir la guía mientras tanto.
        </p>
        <Option title="Opción A: con Compose">
          <p>
            En tu archivo de Compose, añade esto a la lista <code>volumes:</code> de Discodrilo, sin
            quitar lo que ya hay:
          </p>
          {/* Con `key`, al cambiar el texto deja de decir «Copiado.» */}
          <Command key={entry} label="Líneas para Compose" text={entry} />
          <p>Después, en la carpeta de ese archivo:</p>
          <Command label="Volver a crear con Compose" text="docker compose up -d" />
        </Option>
        <Option title="Opción B: con docker run o Docker Desktop">
          <p>
            Para el contenedor y cámbiale el nombre. Si el tuyo no se llama <code>discodrilo</code>,
            cámbialo en las órdenes; si queda un <code>discodrilo-anterior</code> de otra vez,
            elimínalo antes con la última:
          </p>
          <Command
            label="Parar el contenedor y cambiarle el nombre"
            text={"docker stop discodrilo\ndocker rename discodrilo discodrilo-anterior"}
          />
          <p>
            Repite la orden <code>docker run</code> que usaste al instalar, con el mismo volumen de{" "}
            <code>/data</code>, y añade esto junto a los demás <code>-v</code>:
          </p>
          <Command key={line} label="Línea para docker run" text={line} />
          <p>Si no tienes la orden, consulta los puertos, las carpetas y las variables del anterior:</p>
          <Command
            label="Consultar el contenedor anterior"
            text="docker inspect discodrilo-anterior"
          />
          <p>Cuando compruebes que todo funciona, elimina el contenedor anterior:</p>
          <Command label="Eliminar el contenedor anterior" text="docker rm discodrilo-anterior" />
        </Option>
      </section>
      <section className="flex flex-col gap-2 text-sm">
        <h3 className="text-base font-semibold">2. Añádelo en Discodrilo</h3>
        <p className="wrap-anywhere">
          Recarga esta página y, en «Discos y carpetas», pulsa «Añadir carpeta»: «{mount.name}» saldrá en la
          lista. Añádelo entero o elige una de sus carpetas.
        </p>
      </section>
    </>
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
