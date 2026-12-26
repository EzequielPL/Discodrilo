import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { useToast } from "@/components/ui/Toast";
import { FolderPicker } from "./FolderPicker";

/** «Añadir carpeta» en Ajustes. */
export function AddFolderDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  return (
    <Dialog title="Añadir carpeta" onClose={onClose} size="lg">
      <FolderPicker
        onAdded={(share) => {
          toast.success(`Se añadió «${share.name}». Da acceso desde «Usuarios».`);
          onClose();
        }}
        secondary={
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
        }
      />
    </Dialog>
  );
}
