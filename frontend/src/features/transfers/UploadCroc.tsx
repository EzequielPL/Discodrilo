import { useId } from "react";

/**
 * Cocodrilo del panel de subidas oculto (ADR 0027 §95): asoma del agua con una
 * flecha que sube y un anillo con el progreso total; al terminar, un ✓. Decorativo:
 * quien lo usa dice lo mismo en texto. Colores y movimiento en `styles/index.css`.
 */
export function UploadCroc({
  progress,
  still,
  done,
}: {
  /** De 0 a 100. */
  progress: number;
  /** Sin animar: lo que queda está en pausa o espera una decisión. */
  still: boolean;
  done: boolean;
}) {
  const waterline = useId();
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 48 48"
      data-state={done ? "done" : still ? "still" : "moving"}
      className="upload-croc size-full"
    >
      <circle cx="24" cy="24" r="22" fill="var(--color-surface)" stroke="var(--color-line)" strokeWidth="3" />
      <clipPath id={waterline}>
        <circle cx="24" cy="24" r="20" />
      </clipPath>
      <g clipPath={`url(#${waterline})`}>
        <path
          className="croc-arrow"
          d="M24 20V9.5m-5.5 5.6L24 9.5l5.5 5.6"
          fill="none"
          stroke="var(--color-accent)"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <g className="croc-head" fill="var(--croc-skin)" stroke="var(--croc-ink)" strokeWidth="1.6">
          <path d="M12 31v-4.5a5.5 5.5 0 0 1 11 0h2a5.5 5.5 0 0 1 11 0V31Q41 34 36 40H12Q7 34 12 31Z" />
          <g className="croc-eyes" stroke="none">
            <g fill="#fff">
              <circle cx="17.5" cy="26.5" r="3.6" />
              <circle cx="30.5" cy="26.5" r="3.6" />
            </g>
            <g fill="var(--croc-ink)">
              <circle cx="18.2" cy="25.9" r="2" />
              <circle cx="29.8" cy="25.9" r="2" />
            </g>
          </g>
          <rect x="9" y="29.5" width="30" height="12" rx="6" />
          <path d="M18 33.5l.5 1m11.5-1-.5 1" strokeWidth="2.3" strokeLinecap="round" />
        </g>
        <path
          className="croc-wave"
          d="M0 37.8q6-2.6 12 0t12 0 12 0 12 0 12 0 12 0V48H0Z"
          fill="var(--croc-water)"
          stroke="var(--croc-foam)"
          strokeWidth="1.7"
        />
      </g>
      <circle
        className="croc-ring"
        cx="24"
        cy="24"
        r="22"
        pathLength="100"
        transform="rotate(-90 24 24)"
        fill="none"
        stroke="var(--color-accent)"
        strokeWidth="3"
        strokeLinecap="round"
        strokeDasharray="100 100"
        strokeDashoffset={100 - progress}
      />
      {done && (
        <g className="croc-done">
          <circle cx="24" cy="24" r="23.5" fill="var(--color-accent)" />
          <path
            d="m16 24.5 5.5 5.5L32.5 18.5"
            fill="none"
            stroke="var(--color-surface)"
            strokeWidth="3.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      )}
    </svg>
  );
}
