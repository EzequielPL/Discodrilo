import { createContext, useContext } from "react";

export interface UpdatesApi {
  /** Hay una versión nueva, los avisos están activados y aún no se ha abierto el panel. */
  unread: boolean;
  panelOpen: boolean;
  setPanelOpen: (open: boolean) => void;
  /** Diálogo «Cómo actualizar». */
  showHowTo: () => void;
  /** Diálogo para confirmar la actualización desde aquí. */
  confirmInstall: () => void;
}

export const UpdatesContext = createContext<UpdatesApi | null>(null);

export function useUpdatesUi(): UpdatesApi {
  const updates = useContext(UpdatesContext);
  if (!updates) throw new Error("useUpdatesUi fuera de UpdatesProvider");
  return updates;
}
