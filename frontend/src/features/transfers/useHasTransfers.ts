import { useQuery } from "@tanstack/react-query";
import { useMatch } from "react-router";
import { canEditShare } from "@/features/shares/access";
import { api } from "@/lib/api";
import type { Share } from "@/types/api";
import { unfinishedUploadsKey, uploadHistoryKey, useUploads } from "./UploadsProvider";

/**
 * Si «Transferencias» sale en el menú (ADR 0027 §149): a quien puede subir a alguna
 * carpeta y, si solo puede ver, mientras tenga algo ahí (subió algo cuando podía) o la
 * página esté abierta. Falso hasta saberlo, sin parpadeo para quien no la tiene.
 */
export function useHasTransfers(admin: boolean, shares: Share[] | undefined): boolean {
  const { items } = useUploads().state;
  const open = useMatch("/transferencias") !== null;
  const sure = admin || open || items.length > 0 || (shares?.some(canEditShare) ?? false);
  const enabled = !sure && shares !== undefined;
  const history = useQuery({
    // Empieza igual que la de la página: borrarlo o terminar una subida refresca las dos.
    queryKey: [...uploadHistoryKey, "menu"],
    queryFn: ({ signal }) => api.uploadHistory({ limit: 1 }, signal),
    enabled,
  });
  const unfinished = useQuery({
    queryKey: unfinishedUploadsKey,
    queryFn: ({ signal }) => api.unfinishedUploads(signal),
    enabled,
  });
  return (
    sure || Boolean(history.data?.entries.length) || Boolean(unfinished.data?.uploads.length)
  );
}
