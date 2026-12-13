/**
 * Ilustración de una ventana con dos carpetas y una flecha de subida: carpeta
 * vacía del explorador y franja de bienvenida del Inicio (ADR 0027 §44 y §51).
 * Decorativa y pintada solo con tokens (`fill-*`/`stroke-*`), así que sigue al
 * tema claro u oscuro (como la del login, §28). Con `upload={false}`, sin la
 * flecha: para quien no puede subir nada (§60).
 */
export function FolderIllustration({
  className = "",
  upload = true,
}: {
  className?: string;
  upload?: boolean;
}) {
  return (
    <svg viewBox="0 0 200 124" aria-hidden="true" focusable="false" className={className}>
      <circle cx="100" cy="66" r="56" className="fill-selection" />
      <rect x="45" y="36" width="110" height="70" rx="8" strokeWidth="1.5" className="fill-surface stroke-line" />
      <path d="M45 44a8 8 0 0 1 8-8h94a8 8 0 0 1 8 8v5H45z" className="fill-sidebar" />
      <circle cx="54" cy="42.5" r="2" className="fill-control" />
      <circle cx="61" cy="42.5" r="2" className="fill-control" />
      <path
        d="M60 64a3 3 0 0 1 3-3h7l3 3h12a3 3 0 0 1 3 3v14a3 3 0 0 1-3 3H63a3 3 0 0 1-3-3z"
        className="fill-accent"
      />
      <path
        d="M100 64a3 3 0 0 1 3-3h7l3 3h12a3 3 0 0 1 3 3v14a3 3 0 0 1-3 3h-22a3 3 0 0 1-3-3z"
        className="fill-control"
      />
      {upload && (
        <path
          d="M158 28V10M150 18l8-8 8 8"
          fill="none"
          strokeWidth="3.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="stroke-accent"
        />
      )}
    </svg>
  );
}
