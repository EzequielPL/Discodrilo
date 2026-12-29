import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { Command } from "@/components/ui/Command";
import { Dialog } from "@/components/ui/Dialog";
import { TextField } from "@/components/ui/Field";
import { Switch } from "@/components/ui/Switch";
import {
  composeEntry,
  containerError,
  hostPath,
  inspectCommand,
  nameError,
  pathError,
  suggestedName,
  volumeArgument,
  type Mount,
} from "./mountCommand";

interface AddDiskDialogProps {
  /** Nombres de los montajes que ya hay: dos no pueden llamarse igual. */
  mounted: string[];
  onClose: () => void;
}

/**
 * Guía «Cómo conectar otro disco o carpeta»: Discodrilo no puede montarlo, así que prepara las
 * órdenes y dice qué hacer con ellas. No envía nada al servidor.
 */
export function AddDiskDialog({ mounted, onClose }: AddDiskDialogProps) {
  // `null`: sin tocar. La ruta vacía no empieza con un error y el nombre sigue a la ruta.
  const [typedPath, setTypedPath] = useState<string | null>(null);
  const [typedName, setTypedName] = useState<string | null>(null);
  const [readOnly, setReadOnly] = useState(false);
  const [container, setContainer] = useState("discodrilo");

  const path = typedPath ?? "";
  const name = typedName ?? suggestedName(path);
  const source = hostPath(path);
  const wrongName = nameError(name, mounted);
  const mount = source && !wrongName ? { source, name: name.trim(), readOnly } : null;

  return (
    <Dialog title="Cómo conectar otro disco o carpeta" onClose={onClose} size="lg">
      {mounted.length > 0 && (
        <p className="text-sm wrap-anywhere">
          Si la carpeta está dentro de algo que ya está montado ({mounted.join(", ")}), no necesitas
          esta guía: ciérrala y pulsa «Añadir carpeta».
        </p>
      )}
      <p className="text-sm">
        Discodrilo solo ve los discos y las carpetas que montas en su contenedor. Escribe cuál
        quieres conectar y sigue los pasos.
      </p>
      <TextField
        data-autofocus
        label="Ruta en el servidor"
        hint="Por ejemplo, D:\ o D:\Fotos en Windows, o /mnt/datos en Linux. Comprueba que existe: si no, Docker puede crear una carpeta vacía. La ruta no sale de tu navegador."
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
        <Steps
          mount={mount}
          mounted={mounted}
          container={container}
          onContainerChange={setContainer}
        />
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

interface OrderProps {
  mount: Mount;
  mounted: string[];
  container: string;
}

function Steps({
  mount,
  mounted,
  container,
  onContainerChange,
}: OrderProps & { onContainerChange: (name: string) => void }) {
  const entry = composeEntry(mount);
  const wrongContainer = containerError(container);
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
          <TextField
            label="Nombre del contenedor"
            hint="El que tiene ahora en Docker. Las órdenes de abajo ya lo llevan."
            error={wrongContainer}
            value={container}
            onChange={(event) => onContainerChange(event.target.value)}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
          />
          {!wrongContainer && (
            <DockerRunSteps mount={mount} mounted={mounted} container={container.trim()} />
          )}
        </Option>
      </section>
      <section className="flex flex-col gap-2 text-sm">
        <h3 className="text-base font-semibold">2. Añádelo en Discodrilo</h3>
        <p className="wrap-anywhere">
          Recarga esta página y, en «Discos y carpetas», pulsa «Añadir carpeta»: «{mount.name}»
          saldrá en la lista. Añádelo entero o elige una de sus carpetas.
        </p>
      </section>
    </>
  );
}

function DockerRunSteps({ mount, mounted, container }: OrderProps) {
  const inspect = inspectCommand(container, mount);
  const previous = `${container}-anterior`;
  return (
    <>
      <p>
        Pega esto en la terminal del servidor; en Windows, en PowerShell. No cambia nada: escribe la
        orden completa para crear el contenedor, con lo que ya tienes y lo nuevo. Es larga, pero no
        hace falta leerla: «Copiar» la copia entera.
      </p>
      <Command key={inspect} label="Consulta que escribe la orden completa" text={inspect} short />
      <p>Saldrá una orden como la de este ejemplo, con tus datos en lugar de cada «…»:</p>
      <Example mount={mount} mounted={mounted} container={container} />
      <p>
        Copia la que salga en la terminal, no el ejemplo, y comprueba que no falta nada de esto. Las
        opciones especiales, como una red propia o un límite de memoria, no salen: si las usas,
        añádelas.
      </p>
      <p className="wrap-anywhere">
        Para el contenedor y cámbiale el nombre. Si queda un <code>{previous}</code> de otra vez,
        elimínalo antes con la última orden:
      </p>
      <Command
        key={container}
        label="Parar el contenedor y cambiarle el nombre"
        text={`docker stop ${container}\ndocker rename ${container} ${previous}`}
      />
      <p>Pega ahora la orden que copiaste, tal cual, sin cambiar ningún nombre.</p>
      <p>Cuando compruebes que todo funciona, elimina el contenedor anterior:</p>
      <Command
        key={previous}
        label="Eliminar el contenedor anterior"
        text={`docker rm ${previous}`}
      />
    </>
  );
}

/** Cómo es la orden que escribe Docker. Sin «Copiar»: le faltan los datos que solo él sabe. */
function Example({ mount, mounted, container }: OrderProps) {
  const targets = ["/data", ...mounted.map((name) => `/shares/${name}`)];
  return (
    <div
      role="group"
      aria-label="Ejemplo de la orden"
      className="rounded-sm border border-dashed border-line px-3 py-2 font-mono text-xs/5 wrap-anywhere text-muted"
    >
      <p>docker run -d --name {container} …</p>
      {targets.map((target) => (
        <p key={target}>{`-v '…:${target}'`}</p>
      ))}
      <p className="font-semibold text-fg">
        {volumeArgument(mount)} <span className="font-sans font-normal">← lo nuevo</span>
      </p>
      <p>…</p>
    </div>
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
