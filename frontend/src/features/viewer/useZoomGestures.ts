import { useEffect, useRef, type RefObject } from "react";
import { pinchDistance, wheelZoomFactor } from "./zoomGestures";

/**
 * Factor de zoom relativo al anterior y punto del gesto (px desde el borde del
 * contenedor).
 */
export type ZoomHandler = (factor: number, x: number, y: number) => void;

/**
 * Gestos de zoom sobre el contenedor desplazable del visor (ADR 0027 §65): Ctrl
 * + rueda y pellizco del trackpad (que el navegador envía como Ctrl + rueda), el
 * pellizco de Safari en macOS (`gesture*`) y el de dos dedos en pantallas
 * táctiles. Todos amplían solo la previsualización: se cancela el zoom de la
 * página. El contenedor lleva `touch-action: pan-x pan-y` (un dedo desplaza de
 * forma nativa; el pellizco no lo hace el navegador). Los oyentes no son
 * pasivos: React registra `wheel` y `touchmove` como pasivos y no podrían
 * cancelarlo.
 */
export function useZoomGestures(ref: RefObject<HTMLElement | null>, onZoom: ZoomHandler, enabled = true) {
  const handler = useRef(onZoom);
  useEffect(() => {
    handler.current = onZoom;
  });

  useEffect(() => {
    const element = ref.current;
    if (!element || !enabled) return;
    const point = (clientX: number, clientY: number) => {
      const rect = element.getBoundingClientRect();
      return [clientX - rect.left, clientY - rect.top] as const;
    };

    function onWheel(event: WheelEvent) {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const factor = wheelZoomFactor(event.deltaY, event.deltaMode);
      if (factor !== 1) handler.current(factor, ...point(event.clientX, event.clientY));
    }

    // Pellizco táctil: factor respecto al evento anterior, centrado entre los dedos.
    let distance = 0;
    function onTouchStart(event: TouchEvent) {
      distance = event.touches.length === 2 ? pinchDistance(event.touches[0]!, event.touches[1]!) : 0;
    }
    function onTouchMove(event: TouchEvent) {
      if (event.touches.length !== 2 || distance <= 0) return;
      event.preventDefault();
      const [a, b] = [event.touches[0]!, event.touches[1]!];
      const next = pinchDistance(a, b);
      if (next <= 0) return;
      const factor = next / distance;
      distance = next;
      handler.current(factor, ...point((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2));
    }
    function onTouchEnd(event: TouchEvent) {
      if (event.touches.length < 2) distance = 0;
    }

    // Safari: el pellizco del trackpad llega como `gesture*` (no como Ctrl + rueda).
    // En iPhone y iPad llegan además de los táctiles: allí ya amplía el pellizco
    // táctil y solo se cancela el del navegador.
    let gestureScale = 1;
    function onGestureStart(event: Event) {
      event.preventDefault();
      gestureScale = 1;
    }
    function onGestureChange(event: Event) {
      event.preventDefault();
      const gesture = event as Event & { scale: number; clientX: number; clientY: number };
      if (distance > 0 || !(gesture.scale > 0)) return;
      const factor = gesture.scale / gestureScale;
      gestureScale = gesture.scale;
      handler.current(factor, ...point(gesture.clientX, gesture.clientY));
    }

    const active = { passive: false } as const;
    element.addEventListener("wheel", onWheel, active);
    element.addEventListener("touchstart", onTouchStart, active);
    element.addEventListener("touchmove", onTouchMove, active);
    element.addEventListener("touchend", onTouchEnd);
    element.addEventListener("touchcancel", onTouchEnd);
    element.addEventListener("gesturestart", onGestureStart, active);
    element.addEventListener("gesturechange", onGestureChange, active);
    element.addEventListener("gestureend", onGestureStart, active);
    return () => {
      element.removeEventListener("wheel", onWheel);
      element.removeEventListener("touchstart", onTouchStart);
      element.removeEventListener("touchmove", onTouchMove);
      element.removeEventListener("touchend", onTouchEnd);
      element.removeEventListener("touchcancel", onTouchEnd);
      element.removeEventListener("gesturestart", onGestureStart);
      element.removeEventListener("gesturechange", onGestureChange);
      element.removeEventListener("gestureend", onGestureStart);
    };
  }, [ref, enabled]);
}
