import { useEffect, useLayoutEffect, useState, type RefObject } from "react";
import { useToastSpace } from "@/components/ui/toastSpace";

interface ToastRoomOptions {
  /** Lo que se desplaza; en móvil no hace falta: los avisos salen arriba. */
  box: HTMLElement | null;
  /** El propio hueco, siempre montado: donde empieza acaba el contenido. */
  endRef: RefObject<HTMLElement | null>;
  compact: boolean;
  maxHeight: number | undefined;
}

/**
 * Alto del hueco al final del listado para poder subir las últimas filas por encima de
 * un aviso (ADR 0027 §150), en px. Solo si el aviso llega a tapar alguna. No mueve
 * ninguna fila: alarga lo que se desplaza y, al irse el aviso, sigue ahí mientras
 * quitarlo haría saltar la vista, es decir, hasta subir un poco o cambiar de carpeta.
 */
export function useToastRoom({ box, endRef, compact, maxHeight }: ToastRoomOptions): number {
  const space = useToastSpace();
  const [room, setRoom] = useState(0);

  function update() {
    const end = endRef.current;
    if (compact || !box || !end || maxHeight === undefined) {
      setRoom(0);
      return;
    }
    const { top } = box.getBoundingClientRect();
    const content = end.getBoundingClientRect().top - top - box.clientTop + box.scrollTop;
    const height = maxHeight - (box.offsetHeight - box.clientHeight);
    const toastTop = window.innerHeight - space;
    const wanted =
      space > 0 && top + content > toastTop ? Math.max(0, Math.ceil(top + maxHeight - toastTop)) : 0;
    // Hasta dónde se podría bajar con ese hueco: si ya se está más abajo, se conserva el actual.
    if (wanted >= room || box.scrollTop <= Math.max(0, content + wanted - height)) setRoom(wanted);
  }

  // Tras cada render (sin dependencias a propósito), como el alto de la caja: también lo
  // cambian las filas que llegan o se van. React descarta el estado si no cambia.
  useLayoutEffect(update);
  useEffect(() => {
    if (!box || room === 0) return;
    box.addEventListener("scroll", update, { passive: true });
    return () => box.removeEventListener("scroll", update);
  });

  return room;
}
