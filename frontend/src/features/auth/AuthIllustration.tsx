import { useId } from "react";

// Posiciones de las carpetas del explorador dibujado (3 × 2).
const FOLDERS = [
  { x: 155, y: 168 },
  { x: 215, y: 168, selected: true },
  { x: 275, y: 168 },
  { x: 155, y: 232 },
  { x: 215, y: 232 },
  { x: 275, y: 232 },
];

/** Silueta de carpeta de 50 × 40 con su esquina superior izquierda en (x, y). */
function folderPath(x: number, y: number): string {
  return `M${x} ${y + 6}a6 6 0 0 1 6-6h12l6 6h20a6 6 0 0 1 6 6v22a6 6 0 0 1-6 6h-38a6 6 0 0 1-6-6z`;
}

/**
 * Ilustración decorativa del login y la bienvenida: una ventana del explorador
 * con carpetas y la mascota de Discodrilo. Solo usa los tokens de color
 * (clases fill-/stroke-), así que sigue al tema claro u oscuro. Sin texto.
 */
export function AuthIllustration({ className = "" }: { className?: string }) {
  // Id válido en url(#…): useId puede incluir caracteres como «:» o ««».
  const clip = `ilustracion-${useId().replace(/[^\w-]/g, "")}`;
  return (
    <svg
      viewBox="0 0 420 380"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      {/* Fondo: círculo suave y un arco de acento. */}
      <circle cx="230" cy="185" r="140" className="fill-surface" />
      <circle
        cx="230"
        cy="185"
        r="160"
        fill="none"
        strokeWidth="3"
        strokeLinecap="round"
        strokeDasharray="250 1006"
        transform="rotate(-20 230 185)"
        className="stroke-accent opacity-60"
      />

      {/* Ventana del explorador. */}
      <rect x="80" y="132" width="270" height="180" rx="14" className="fill-accent opacity-15" />
      <clipPath id={clip}>
        <rect x="70" y="120" width="270" height="180" rx="14" />
      </clipPath>
      <g clipPath={`url(#${clip})`}>
        <rect x="70" y="120" width="270" height="180" className="fill-surface" />
        <rect x="70" y="120" width="270" height="30" className="fill-sidebar" />
        <rect x="70" y="150" width="64" height="150" className="fill-sidebar" />
      </g>
      <rect
        x="70"
        y="120"
        width="270"
        height="180"
        rx="14"
        fill="none"
        strokeWidth="2"
        className="stroke-line"
      />
      <line x1="70" y1="150" x2="340" y2="150" strokeWidth="2" className="stroke-line" />
      {[92, 106, 120].map((cx) => (
        <circle key={cx} cx={cx} cy="135" r="4" className="fill-control" />
      ))}
      {[0, 1, 2, 3].map((i) => (
        <rect
          key={i}
          x="84"
          y={168 + i * 20}
          width={i === 0 ? 38 : 30}
          height="6"
          rx="3"
          className={i === 0 ? "fill-accent" : "fill-line"}
        />
      ))}
      {FOLDERS.map(({ x, y, selected }) => (
        <g key={`${x}-${y}`}>
          {selected && (
            <rect x={x - 6} y={y - 6} width="62" height="66" rx="8" className="fill-selection" />
          )}
          <path d={folderPath(x, y)} className={selected ? "fill-accent" : "fill-accent opacity-70"} />
          <rect x={x + 7} y={y + 46} width="36" height="5" rx="2.5" className="fill-line" />
        </g>
      ))}

      {/* Mascota (el logo) en una insignia que sobresale de la ventana. */}
      <g transform="translate(36 62)">
        <rect
          x="0"
          y="0"
          width="88"
          height="88"
          rx="24"
          strokeWidth="6"
          className="fill-accent stroke-selection"
        />
        <g transform="translate(4 4)">
          <path
            d="M9 49L19 29L28 34L39 20L49 30L58 25L70 35L73 46L49 46L43 52L71 53L63 63L29 63L18 56Z"
            className="fill-on-accent"
          />
          <circle cx="57" cy="36" r="3" className="fill-accent" />
          <path d="M51 46L56 51L61 46L66 51L71 46" className="fill-on-accent" />
        </g>
      </g>

      {/* Subida completada. */}
      <circle cx="340" cy="296" r="26" strokeWidth="6" className="fill-accent stroke-selection" />
      <path
        d="M328 296l8 8 15-16"
        fill="none"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="stroke-on-accent"
      />

      {/* Flecha de subida. */}
      <circle cx="362" cy="108" r="20" strokeWidth="2" className="fill-surface stroke-line" />
      <path
        d="M362 117v-18m-7 7l7-7 7 7"
        fill="none"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="stroke-accent"
      />
    </svg>
  );
}
