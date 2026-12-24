import { useQueryClient } from "@tanstack/react-query";
import { FolderDown, FolderOpen, FolderPlus } from "lucide-react";
import { useCallback, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router";
import { errorMessage } from "@/components/ui/QueryState";
import { useToast } from "@/components/ui/Toast";
import { fromTouch } from "@/lib/nativeContextMenu";
import { ContextMenu, menuOffset, type MenuPoint } from "./ContextMenu";
import { NameDialog } from "./NameDialog";
import { explorerHref } from "./paths";
import { useFolderDownload } from "./useDownloads";

interface FolderTarget {
  shareId: string;
  /** Ruta dentro del share ("" = raíz). */
  path: string;
  name: string;
  canEdit: boolean;
}

/**
 * Menú contextual de las carpetas que están fuera del listado (ADR 0027 §94):
 * tarjetas de Inicio, menú lateral y migas. Abrir, Nueva carpeta (dentro de ella,
 * con `editar`) y Descargar carpeta; una carpeta compartida no se renombra, mueve
 * ni elimina. `openFor` va en el `onContextMenu` del enlace o de lo que lo
 * contiene, y `menu` (con su diálogo), en cualquier punto del componente.
 */
export function useFolderMenu() {
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const download = useFolderDownload((error) => toast.error(errorMessage(error)));
  const [state, setState] = useState<{
    folder: FolderTarget;
    anchor: HTMLElement;
    offset: MenuPoint;
  } | null>(null);
  /** Carpeta en la que se está creando otra. */
  const [parent, setParent] = useState<FolderTarget | null>(null);

  function openFor(folder: FolderTarget) {
    return (event: MouseEvent<HTMLElement>) => {
      // Con el dedo queda la pulsación larga del sistema sobre el enlace.
      if (fromTouch(event.nativeEvent)) return;
      event.preventDefault();
      setState({ folder, anchor: event.currentTarget, offset: menuOffset(event) });
    };
  }

  const close = useCallback(
    (restoreFocus: boolean) => {
      const anchor = state?.anchor;
      if (restoreFocus && anchor) {
        (anchor.matches("a") ? anchor : anchor.querySelector<HTMLElement>("a"))?.focus();
      }
      setState(null);
    },
    [state],
  );

  const contextMenu = state && (
    <ContextMenu
      label={`Acciones de la carpeta ${state.folder.name}`}
      heading={state.folder.name}
      anchor={state.anchor}
      offset={state.offset}
      onClose={close}
      groups={[
        [
          {
            label: "Abrir",
            icon: FolderOpen,
            onSelect: () => {
              close(true);
              navigate(explorerHref(state.folder.shareId, state.folder.path));
            },
          },
          ...(state.folder.canEdit
            ? [
                {
                  label: "Nueva carpeta",
                  icon: FolderPlus,
                  onSelect: () => {
                    // El foco, antes en el enlace: es a quien lo devuelve el diálogo.
                    close(true);
                    setParent(state.folder);
                  },
                },
              ]
            : []),
          {
            label: "Descargar carpeta",
            icon: FolderDown,
            onSelect: () => {
              close(true);
              download.mutate(state.folder);
            },
          },
        ],
      ]}
    />
  );

  // En `body`: el menú lateral recorta lo que se sale de él.
  const dialog =
    parent &&
    createPortal(
      <NameDialog
        mode="create"
        shareId={parent.shareId}
        parent={parent.path}
        parentName={parent.name}
        onClose={() => setParent(null)}
        onDone={(created) => {
          setParent(null);
          toast.success(`Carpeta «${created.name}» creada en «${parent.name}».`);
          // Puede ser la que se está viendo (menú lateral y migas).
          void queryClient.invalidateQueries({ queryKey: ["entries", parent.shareId] });
          void queryClient.invalidateQueries({ queryKey: ["folder-picker", parent.shareId] });
        }}
      />,
      document.body,
    );

  return {
    openFor,
    menu: (
      <>
        {contextMenu}
        {dialog}
      </>
    ),
  };
}
