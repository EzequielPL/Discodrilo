import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useToast } from "@/components/ui/Toast";
import { UpdatesContext, type UpdatesApi } from "./context";
import { HowToDialog } from "./HowToDialog";
import { useUpdates } from "./queries";
import { readSeen, writeSeen } from "./seen";

/**
 * Aviso de versiones nuevas (RF-12, ADR 0031): el emergente sale una vez por versión y
 * el contador de «Notificaciones» sigue hasta abrir el panel. También lleva la guía para
 * actualizar. Para quien no es admin no hay datos, así que no hace nada.
 */
export function UpdatesProvider({ children }: { children: ReactNode }) {
  const updates = useUpdates().data;
  const [panelOpen, setOpen] = useState(false);
  const [opened, setOpened] = useState(() => readSeen("opened"));
  const [howTo, setHowTo] = useState(false);

  const announced = updates?.enabled && updates.update_available ? updates.latest?.version : undefined;

  const setPanelOpen = useCallback(
    (open: boolean) => {
      setOpen(open);
      if (open && announced) {
        writeSeen("opened", announced);
        setOpened(announced);
      }
    },
    [announced],
  );

  useAnnouncement(announced, setPanelOpen);
  useInstalledVersion(updates?.current_version, howTo);

  const api = useMemo<UpdatesApi>(
    () => ({
      unread: announced !== undefined && announced !== opened,
      panelOpen,
      setPanelOpen,
      showHowTo: () => setHowTo(true),
    }),
    [announced, opened, panelOpen, setPanelOpen],
  );

  return (
    <UpdatesContext.Provider value={api}>
      {children}
      {howTo && updates?.latest && (
        <HowToDialog version={updates.latest.version} onClose={() => setHowTo(false)} />
      )}
    </UpdatesContext.Provider>
  );
}

/** Aviso emergente, una vez por versión en este navegador. */
function useAnnouncement(version: string | undefined, setPanelOpen: (open: boolean) => void) {
  const toast = useToast();
  // El aviso puede pulsarse cuando el panel ya conoce otra versión.
  const openPanel = useRef(setPanelOpen);
  useEffect(() => {
    openPanel.current = setPanelOpen;
  }, [setPanelOpen]);
  // Con el almacenamiento bloqueado, al menos no se repite hasta recargar.
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (!version || last.current === version || readSeen("announced") === version) return;
    last.current = version;
    writeSeen("announced", version);
    toast.info(`Discodrilo ${version} disponible`, {
      label: "Ver",
      onClick: () => openPanel.current(true),
    });
  }, [version, toast]);
}

/**
 * El servidor volvió con otra versión: ofrece recargar, sin quitarle la página a nadie.
 * Con la guía abierta espera a que se cierre, porque el diálogo tapa los avisos.
 */
function useInstalledVersion(version: string | undefined, waiting: boolean) {
  const toast = useToast();
  const previous = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!version || waiting) return;
    const before = previous.current;
    previous.current = version;
    if (!before || before === version) return;
    toast.info(`Discodrilo se actualizó a la versión ${version}.`, {
      label: "Recargar",
      onClick: () => window.location.reload(),
    });
  }, [version, waiting, toast]);
}
