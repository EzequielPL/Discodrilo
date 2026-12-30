import { Maximize } from "lucide-react";
import { useCallback, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { Alert } from "@/components/ui/Alert";
import { Fallback } from "./Fallback";
import { isUnfinishedJpeg, jpegDamage, type ImageDamage } from "./imageDamage";
import { extensionOf } from "./types";
import { useZoomGestures } from "./useZoomGestures";
import { TOOLBAR_CLASS, ZoomControls } from "./ZoomControls";
import { scrollForZoom } from "./zoomGestures";

interface ImageViewProps {
  url: string;
  name: string;
  onDownload: () => void;
}

/** Zoom máximo de una imagen (8 = 800 % de su tamaño real). */
export const MAX_IMAGE_SCALE = 8;

/** Paso de los botones de zoom de la imagen. */
const IMAGE_STEP = 1.25;

/** Píxeles a partir de los que decodificar puede tardar lo bastante para notarse. */
const LARGE_IMAGE = 4_000_000;
/** Espera antes de preguntar si ya está decodificada. */
const DECODE_DELAY = 200;

interface Size {
  width: number;
  height: number;
}

/** Estado del contenedor al pedir un zoom en un punto, para conservarlo al pintar. */
interface PendingZoom {
  x: number;
  y: number;
  left: number;
  top: number;
  width: number;
  height: number;
  from: number;
}

/**
 * Imagen ajustada a la ventana, con zoom (ADR 0027 §65): botones, Ctrl + rueda,
 * pellizco (trackpad y táctil) y doble clic o doble toque, que alterna entre
 * ajustar y el 100 % (el doble si la imagen ya cabe a tamaño real). El zoom
 * amplía solo la imagen, con el punto del gesto fijo: el contenedor se desplaza
 * de forma nativa (un dedo, rueda, barras y ← →) y, con ratón, también
 * arrastrando. El tamaño se aplica a la propia `<img>` (el navegador la escala
 * desde la imagen ya decodificada). El SVG también va en `<img>` (nunca inline,
 * `<object>` ni `<iframe>`): así el navegador no ejecuta sus scripts (§4); sin
 * tamaño propio no tiene zoom. Quien lo usa le pone `key` por archivo para
 * reiniciar el estado (carga y zoom).
 */
export function ImageView({ url, name, onDownload }: ImageViewProps) {
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [decoding, setDecoding] = useState(false);
  const [damage, setDamage] = useState<ImageDamage>("none");
  const [natural, setNatural] = useState<Size | null>(null);
  // Hueco disponible (el contenedor menos su margen), en px CSS.
  const [box, setBox] = useState<Size | null>(null);
  const [zoom, setZoom] = useState<"fit" | number>("fit");
  const [dragging, setDragging] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  // Escala ya pintada y la última pedida (los gestos se encadenan entre renders).
  const shownRef = useRef<number | null>(null);
  const targetRef = useRef(1);
  const pendingRef = useRef<PendingZoom | null>(null);
  const dragRef = useRef<{ x: number; y: number; left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const element = scrollRef.current;
    const content = contentRef.current;
    if (!element || !content) return;
    const measure = () => {
      const pad = Number.parseFloat(getComputedStyle(content).paddingLeft) || 0;
      setBox({
        width: Math.max(1, element.clientWidth - 2 * pad),
        height: Math.max(1, element.clientHeight - 2 * pad),
      });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [state, damage]);

  function onLoad(image: HTMLImageElement) {
    const { naturalWidth: width, naturalHeight: height } = image;
    if (width > 0 && height > 0) setNatural({ width, height });
    setState("ready");
    // `load` llega antes de decodificar: con una foto grande quedaba un rato la pantalla en
    // blanco. «Cargando imagen…» sigue detrás hasta que se puede pintar (§159). `decode()`
    // compite con el pintado y lo retrasa: se deja para cuando lo normal ya se ve.
    if (width * height > LARGE_IMAGE && typeof image.decode === "function") {
      setDecoding(true);
      const done = () => setDecoding(false);
      window.setTimeout(() => image.decode().then(done, done), DECODE_DELAY);
    }
    if (!["jpg", "jpeg"].includes(extensionOf(name) ?? "")) return;
    void isUnfinishedJpeg(url).then((unfinished) => {
      if (unfinished) setDamage(jpegDamage(image));
    });
  }

  const zoomable = state === "ready" && natural !== null && box !== null;
  // Ajustar: nunca más grande que su tamaño real (como antes del zoom).
  const fit =
    natural && box ? Math.max(0.01, Math.min(1, box.width / natural.width, box.height / natural.height)) : 1;
  const max = Math.max(MAX_IMAGE_SCALE, fit);
  const scale = zoom === "fit" ? fit : Math.min(max, Math.max(fit, zoom));
  const canPan = zoomable && (natural.width * scale > box.width + 0.5 || natural.height * scale > box.height + 0.5);

  /** Cambia el zoom dejando fijo el punto `(x, y)` del contenedor (por defecto, el centro). */
  const zoomTo = useCallback(
    (target: number, x?: number, y?: number) => {
      const element = scrollRef.current;
      const next = Math.min(max, Math.max(fit, target));
      targetRef.current = next;
      // Sin cambio (ya en el tope) no hay nada que conservar al pintar.
      if (element && shownRef.current !== null && Math.abs(next - shownRef.current) > 1e-9) {
        pendingRef.current = {
          x: x ?? element.clientWidth / 2,
          y: y ?? element.clientHeight / 2,
          left: element.scrollLeft,
          top: element.scrollTop,
          width: element.scrollWidth,
          height: element.scrollHeight,
          from: shownRef.current,
        };
      }
      setZoom(next <= fit * 1.001 ? "fit" : next);
    },
    [fit, max],
  );

  // Con la imagen ya a su nuevo tamaño, el punto del gesto vuelve bajo el cursor.
  useLayoutEffect(() => {
    const element = scrollRef.current;
    const pending = pendingRef.current;
    pendingRef.current = null;
    if (element && pending && pending.from > 0) {
      const ratio = scale / pending.from;
      element.scrollLeft = scrollForZoom(pending.left, pending.width, element.scrollWidth, pending.x, ratio);
      element.scrollTop = scrollForZoom(pending.top, pending.height, element.scrollHeight, pending.y, ratio);
    }
    shownRef.current = scale;
    targetRef.current = scale;
  }, [scale]);

  useZoomGestures(scrollRef, (factor, x, y) => {
    if (zoomable) zoomTo(targetRef.current * factor, x, y);
  });

  if (state === "error") {
    return (
      <Fallback title="No se pudo mostrar la imagen" tone="error" onDownload={onDownload}>
        Puede que el archivo esté dañado o que tu navegador no admita este formato.
      </Fallback>
    );
  }

  if (damage === "blank") {
    return (
      <Fallback title="Esta foto está dañada" tone="error" onDownload={onDownload}>
        El archivo está incompleto y no se puede ver nada de ella.
      </Fallback>
    );
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    const element = scrollRef.current;
    if (!element || !canPan || event.pointerType !== "mouse" || event.button !== 0) return;
    // Sin el arrastre nativo de la imagen (el «fantasma» que se puede soltar fuera).
    event.preventDefault();
    element.focus({ preventScroll: true });
    element.setPointerCapture?.(event.pointerId);
    dragRef.current = { x: event.clientX, y: event.clientY, left: element.scrollLeft, top: element.scrollTop };
    setDragging(true);
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const element = scrollRef.current;
    const drag = dragRef.current;
    if (!element || !drag) return;
    element.scrollLeft = drag.left - (event.clientX - drag.x);
    element.scrollTop = drag.top - (event.clientY - drag.y);
  }

  function endDrag() {
    dragRef.current = null;
    setDragging(false);
  }

  const size = zoomable
    ? { width: natural.width * scale, height: natural.height * scale }
    : box
      ? { width: box.width, height: box.height }
      : undefined;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div role="toolbar" aria-label="Controles de la imagen" className={TOOLBAR_CLASS}>
        {/* 100 % es el tamaño real; los botones, ×1,25 (hasta 800 % en pocos pasos). */}
        <ZoomControls
          percent={scale * 100}
          min={fit * 100}
          max={max * 100}
          onChange={(percent) => zoomTo(percent / 100)}
          stepUp={(percent) => percent * IMAGE_STEP}
          stepDown={(percent) => percent / IMAGE_STEP}
          disabled={!zoomable}
          fitLabel="Ajustar a la ventana"
          fitIcon={<Maximize aria-hidden="true" className="size-4" />}
          fitted={zoom === "fit"}
          onFit={() => zoomTo(fit)}
        />
      </div>
      {damage === "partial" && (
        <Alert tone="warning" className="m-2 mb-0">
          Esta foto está dañada: el archivo está incompleto y falta una parte.
        </Alert>
      )}
      <div className="relative flex min-h-0 flex-1 flex-col">
        {(state === "loading" || decoding) && (
          <p
            role="status"
            className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-muted"
          >
            Cargando imagen…
          </p>
        )}
        {/* Único desplazable: `m-auto` centra la imagen mientras cabe y, ampliada,
            deja recorrer todo su borde (el centrado con flex recortaría el izquierdo). */}
        <div
          ref={scrollRef}
          tabIndex={0}
          role="region"
          aria-label="Imagen"
          onDoubleClick={(event) => {
            const element = scrollRef.current;
            if (!zoomable || !element) return;
            const rect = element.getBoundingClientRect();
            const target = zoom === "fit" ? (fit < 1 ? 1 : 2 * fit) : fit;
            zoomTo(target, event.clientX - rect.left, event.clientY - rect.top);
          }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          // `relative`: la imagen, por encima de «Cargando imagen…».
          className={`relative flex min-h-0 flex-1 touch-pan-x touch-pan-y overflow-auto overscroll-contain -outline-offset-2 ${
            canPan ? (dragging ? "cursor-grabbing" : "cursor-grab") : ""
          }`}
        >
          <div ref={contentRef} className="m-auto shrink-0 p-2 sm:p-4">
            <img
              src={url}
              alt={name}
              decoding="async"
              draggable={false}
              onLoad={(event) => onLoad(event.currentTarget)}
              onError={() => setState("error")}
              style={size}
              className={`block max-w-none select-none ${zoomable ? "" : "object-contain"} ${
                state === "loading" ? "opacity-0" : ""
              }`}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
