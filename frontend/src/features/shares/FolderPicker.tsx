import { ChevronRight, HardDrive } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { FileIcon } from "@/components/ui/FileIcon";
import { errorMessage } from "@/components/ui/QueryState";
import { crumbs } from "@/features/explorer/paths";
import { ApiError } from "@/lib/api";
import type { AdminShare, Disk, FolderStatus } from "@/types/api";
import { placeName, placeText } from "./place";
import { useAddShare, useDisks, useFolders, type Place } from "./queries";

const GONE = "Esta carpeta ya no existe. Elige otra.";
const isMissing = (error: unknown) => error instanceof ApiError && error.status === 404;

/** Por qué no se puede añadir la carpeta abierta; null si se puede. */
function blockedReason(place: Place, status: FolderStatus): string | null {
  const name = `«${placeName(place)}»`;
  switch (status) {
    case "available":
      return null;
    case "contains_added":
      return `No puedes añadir ${name} ${place.path ? "" : "entero "}porque contiene carpetas añadidas. Elige otra carpeta o quita antes esas.`;
    case "added":
      return `${name} ya está añadida.`;
    case "inside_added":
      return `${name} está dentro de una carpeta ya añadida.`;
    case "unreadable":
      return `El servidor no tiene permiso para leer ${name}.`;
  }
}

/** Lo que se dice de cada carpeta de la lista: su estado o por qué no se puede abrir. */
const FOLDER_NOTES: Record<FolderStatus, string> = {
  available: "",
  contains_added: "Contiene una carpeta añadida",
  added: "Ya añadida",
  inside_added: "Dentro de una carpeta añadida",
  unreadable: "Sin permiso de lectura",
};

function diskNote(disk: Disk): string {
  if (disk.added === "whole") return "Ya añadido";
  return [
    disk.added === "folders" && "Contiene carpetas añadidas",
    disk.read_only && "Solo lectura",
  ]
    .filter(Boolean)
    .join(" · ");
}

interface FolderPickerProps {
  onAdded: (share: AdminShare) => void;
  /** Botón que acompaña al de añadir («Cancelar», «Ahora no»). */
  secondary: ReactNode;
}

/**
 * Elegir qué se comparte (RF-13): la lista de discos y, dentro, sus carpetas, con las
 * migas de «Mover a…». Se añade la carpeta abierta y el botón la nombra. La usan el
 * diálogo de Ajustes y el primer arranque.
 */
export function FolderPicker({ onAdded, secondary }: FolderPickerProps) {
  const [place, setPlace] = useState<Place | null>(null);
  const hintId = useId();
  const current = useRef<HTMLButtonElement>(null);
  const moveFocus = useRef(false);

  // Al volver a la lista de discos se piden otra vez: alguno puede haber cambiado.
  const disks = useDisks({ enabled: place === null });
  const folders = useFolders(place);
  const add = useAddShare((share) => {
    open(null);
    onAdded(share);
  });

  function open(next: Place | null) {
    moveFocus.current = true;
    add.reset();
    setPlace(next);
  }

  // La fila pulsada desaparece al abrirla: el foco va a la miga de la carpeta abierta,
  // que además la anuncia. Al montar no se toca (lo coloca el diálogo).
  useLayoutEffect(() => {
    if (moveFocus.current) current.current?.focus();
    moveFocus.current = false;
  }, [place]);

  const listing = place ? folders : disks;
  // Un 404 al recargar vale más que la lista guardada.
  const failed = listing.isError && (!listing.data || isMissing(listing.error));
  const status = failed ? undefined : folders.data?.status;
  const reason = place && status ? blockedReason(place, status) : null;

  const trail: { name: string; place: Place | null }[] = [{ name: "Discos", place: null }];
  if (place) {
    trail.push({ name: place.mount, place: { mount: place.mount, path: "" } });
    for (const { name, path } of crumbs(place.path)) {
      trail.push({ name, place: { mount: place.mount, path } });
    }
  }
  const parent = trail.at(-2);

  let content: ReactNode;
  if (failed) {
    content = (
      <div className="flex flex-col items-start gap-2 p-3">
        <Alert tone="error">
          {place?.path && isMissing(listing.error) ? GONE : errorMessage(listing.error)}
        </Alert>
        {parent && isMissing(listing.error) ? (
          <Button variant="secondary" onClick={() => open(parent.place)}>
            Volver a «{parent.name}»
          </Button>
        ) : (
          <Button variant="secondary" onClick={() => void listing.refetch()}>
            Reintentar
          </Button>
        )}
      </div>
    );
  } else if (!listing.data) {
    content = (
      <p role="status" className="p-3 text-sm text-muted">
        {place ? "Cargando carpetas…" : "Cargando discos…"}
      </p>
    );
  } else if (!place) {
    const list = disks.data?.disks ?? [];
    content =
      list.length === 0 ? (
        <p className="p-3 text-sm text-muted">
          No hay discos montados. Monta alguno en <code>/shares</code> y recrea el contenedor.
        </p>
      ) : (
        <ul aria-label="Discos">
          {list.map((disk) => (
            <PickerRow
              key={disk.mount}
              icon={<HardDrive aria-hidden="true" className="size-4 shrink-0 text-muted" />}
              name={disk.mount}
              note={diskNote(disk)}
              disabled={disk.added === "whole"}
              onOpen={() => open({ mount: disk.mount, path: "" })}
            />
          ))}
        </ul>
      );
  } else {
    const list = folders.data?.folders ?? [];
    content =
      list.length === 0 ? (
        <p className="p-3 text-sm text-muted">No hay subcarpetas aquí.</p>
      ) : (
        <>
          <ul aria-label="Carpetas">
            {list.map((folder) => (
              <PickerRow
                key={folder.path}
                icon={<FileIcon name="folder" className="size-4 shrink-0" />}
                name={folder.name}
                note={FOLDER_NOTES[folder.status]}
                disabled={folder.status !== "available" && folder.status !== "contains_added"}
                onOpen={() => open({ mount: place.mount, path: folder.path })}
              />
            ))}
          </ul>
          {folders.data?.truncated && (
            <p className="border-t border-line p-3 text-sm text-muted">
              Hay más carpetas: solo se muestran las {list.length} primeras.
            </p>
          )}
        </>
      );
  }

  return (
    <div className="flex flex-col gap-4">
      <nav aria-label="Ruta de la carpeta">
        <ol className="flex flex-wrap items-center gap-1 text-sm">
          <li>
            <HardDrive aria-hidden="true" className="size-4 text-muted" />
          </li>
          {trail.map((item, index) => {
            const last = index === trail.length - 1;
            return (
              <li key={index} className="flex min-w-0 items-center gap-1">
                {index > 0 && (
                  <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted" />
                )}
                <button
                  ref={last ? current : undefined}
                  type="button"
                  onClick={() => {
                    if (!last) open(item.place);
                  }}
                  aria-current={last ? "location" : undefined}
                  className={`inline-flex min-h-8 max-w-40 items-center rounded-sm px-1 hover:text-accent ${
                    last ? "font-semibold text-fg" : "text-muted"
                  }`}
                >
                  <span className="truncate">{item.name}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      {/* Con `key`, cada carpeta empieza por arriba. */}
      <div
        key={place ? placeText(place) : ""}
        className="flex max-h-72 min-h-40 flex-col overflow-auto rounded-sm border border-line"
      >
        {content}
      </div>

      <div id={hintId} aria-live="polite" className="break-words text-sm empty:hidden">
        {!place ? (
          <p className="text-muted">
            Abre un disco para añadirlo entero o elegir una de sus carpetas.
          </p>
        ) : reason ? (
          !add.isError && <p className="text-muted">{reason}</p>
        ) : (
          status && (
            <p>
              Se añadirá: <span className="font-medium">«{placeText(place)}»</span>
              {!place.path && <span className="text-muted"> (disco entero)</span>}
            </p>
          )
        )}
      </div>
      {add.isError && (
        <Alert tone="error">
          {place?.path && isMissing(add.error) ? GONE : errorMessage(add.error)}
        </Alert>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {secondary}
        <Button
          onClick={() => {
            if (place) add.mutate(place);
          }}
          disabled={!place || status !== "available"}
          aria-describedby={hintId}
          pending={add.isPending}
          pendingLabel="Añadiendo…"
          className="max-w-full"
        >
          <span className="truncate">Añadir{place && ` «${placeName(place)}»`}</span>
        </Button>
      </div>
    </div>
  );
}

function PickerRow({
  icon,
  name,
  note,
  disabled,
  onOpen,
}: {
  icon: ReactNode;
  name: string;
  note: string;
  disabled: boolean;
  onOpen: () => void;
}) {
  return (
    <li className="border-b border-line last:border-b-0">
      <button
        type="button"
        disabled={disabled}
        onClick={onOpen}
        className="group flex min-h-11 w-full items-center gap-3 px-3 py-1.5 text-left text-sm hover:bg-selection disabled:cursor-not-allowed disabled:hover:bg-transparent"
      >
        {/* Se atenúa sin tocar el motivo, que hay que poder leer. */}
        <span className="flex min-w-0 flex-1 items-center gap-3 group-disabled:opacity-50">
          {icon}
          <span className="truncate">{name}</span>
        </span>
        {note && <span className="max-w-1/2 text-right text-xs text-muted">{note}</span>}
        {!disabled && <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted" />}
      </button>
    </li>
  );
}
