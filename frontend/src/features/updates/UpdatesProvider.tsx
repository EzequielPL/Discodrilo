import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useToast } from "@/components/ui/Toast";
import { summarize } from "@/features/transfers/state";
import { useUploads } from "@/features/transfers/UploadsProvider";
import type { UpdateStatus } from "@/types/api";
import { UpdatesContext, type UpdatesApi } from "./context";
import { HowToDialog, InstallDialog, InstallingDialog } from "./dialogs";
import { FAILED, UNCHANGED } from "./messages";
import { useUpdates } from "./queries";
import { readSeen, reloadUpdated, takeUpdated, writeSeen } from "./seen";

/**
 * Aviso de versiones nuevas (RF-12, ADR 0031): el emergente sale una vez por versión y
 * el contador de «Notificaciones» sigue hasta abrir el panel. También lleva la
 * actualización desde la web, que continúa aunque se cambie de página. Para quien no
 * es admin no hay datos, así que no hace nada.
 */
export function UpdatesProvider({ children }: { children: ReactNode }) {
  const updates = useUpdates().data;
  const [panelOpen, setOpen] = useState(false);
  const [opened, setOpened] = useState(() => readSeen("opened"));
  const [dialog, setDialog] = useState<"howTo" | "install" | null>(null);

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
  useFinishedInstall(updates);

  const api = useMemo<UpdatesApi>(
    () => ({
      unread: announced !== undefined && announced !== opened,
      panelOpen,
      setPanelOpen,
      showHowTo: () => setDialog("howTo"),
      confirmInstall: () => setDialog("install"),
    }),
    [announced, opened, panelOpen, setPanelOpen],
  );

  const installing = updates?.installer.state === "installing";
  return (
    <UpdatesContext.Provider value={api}>
      {children}
      {installing && <InstallingDialog version={updates.latest?.version} />}
      {!installing && dialog === "howTo" && updates?.latest && (
        <HowToDialog status={updates} onClose={() => setDialog(null)} />
      )}
      {!installing && dialog === "install" && updates?.latest && (
        <InstallDialog version={updates.latest.version} onClose={() => setDialog(null)} />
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

/** Qué pasó con la instalación: recarga con la versión nueva o dice que no se pudo. */
function useFinishedInstall(status: UpdateStatus | undefined) {
  const toast = useToast();
  const uploading = summarize(useUploads().state.items).active > 0;
  const previous = useRef<UpdateStatus | undefined>(undefined);

  // Tras la recarga. `takeUpdated` lo borra al leerlo: con efectos dobles sale una vez.
  useEffect(() => {
    const version = takeUpdated();
    if (version) toast.success(`Discodrilo se actualizó a la versión ${version}.`);
  }, [toast]);

  useEffect(() => {
    const before = previous.current;
    previous.current = status;
    if (!before || !status) return;
    const version = status.current_version;
    const waited = before.installer.state === "installing";
    if (before.current_version !== version) {
      // Recargar solo cortaría las subidas de esta pestaña, que siguen solas al volver
      // el servidor; y, si se actualizó a mano, tampoco se le quita la página a nadie.
      if (waited && !uploading) reloadUpdated(version);
      else {
        toast.info(`Discodrilo se actualizó a la versión ${version}.`, {
          label: "Recargar",
          onClick: () => reloadUpdated(version),
        });
      }
    } else if (waited && status.installer.state !== "installing") {
      if (status.installer.last_result === "unchanged") toast.info(UNCHANGED);
      else toast.error(FAILED);
    }
  }, [status, uploading, toast]);
}
